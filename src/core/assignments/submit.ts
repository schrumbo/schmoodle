import {
  currentSubmission,
  fetchSubmissionStatus,
  plainText,
  removeSubmission,
  saveSubmission,
  submitForGrading,
  type Assignment,
  type MoodleFile,
  type Submission,
  type SubmissionStatus,
} from "../moodle/assignments";
import type { MoodleClient, Upload } from "../moodle/client";
import { MoodleError } from "../moodle/errors";
import { list, record, text } from "../moodle/parse";
import type { VaultFiles } from "../storage/ports";
import { fileKey, planSubmission, problemsOf, type Draft, type Problem } from "./plan";

/** What sending needs. */
export interface SendDeps {
  readonly client: MoodleClient;
  readonly userId: number;
  readonly vault: VaultFiles;
  /** Markdown as the HTML that goes to Moodle; `sourcePath` resolves its links. */
  readonly render: (markdown: string, sourcePath: string) => Promise<string>;
}

/** What is happening right now. */
export type Step =
  | { readonly kind: "check" }
  | {
      readonly kind: "download";
      readonly name: string;
      readonly index: number;
      readonly total: number;
    }
  | { readonly kind: "upload"; readonly total: number }
  | { readonly kind: "save" }
  | { readonly kind: "verify" };

/** How a write ended. Only `done` means Moodle holds what was asked for. */
export type Outcome =
  | { readonly kind: "done"; readonly status: SubmissionStatus }
  /** Moodle changed since the user looked; nothing was sent. */
  | { readonly kind: "changed" }
  /** Moodle no longer takes changes; nothing was sent. */
  | { readonly kind: "closed" }
  | { readonly kind: "invalid"; readonly problems: readonly Problem[] }
  /** Moodle objected; `untouched` says whether the submission is still as before. */
  | { readonly kind: "rejected"; readonly reasons: readonly string[]; readonly untouched: boolean }
  /** Sent, but Moodle holds something else than asked. */
  | { readonly kind: "mismatch" }
  /** Sent, but Moodle could not be asked what it holds now. */
  | { readonly kind: "unconfirmed" };

const HTML = 1;
const PLACEHOLDER = "@@PLUGINFILE@@/";

/** Changes whenever the submission does; compare what the user saw with what Moodle holds. */
export function fingerprint(submission: Submission | null): string {
  if (!submission) return "";
  if (submission.state === "new" && !submission.files.length && !submission.text) return "";
  return JSON.stringify([
    submission.id,
    submission.state,
    submission.modified,
    submission.files.map((file) => [fileKey(file), file.size, file.modified]),
  ]);
}

const signature = (files: readonly { name: string; path?: string; size: number }[]) =>
  JSON.stringify(files.map((file) => `${fileKey(file)}:${file.size}`).sort());

async function download(
  client: MoodleClient,
  files: readonly MoodleFile[],
  onStep: (step: Step) => void,
): Promise<Upload[]> {
  const loaded: Upload[] = [];
  for (const [index, file] of files.entries()) {
    onStep({ kind: "download", name: file.name, index: index + 1, total: files.length });
    const data = await client.download(file.url);
    if (data.byteLength !== file.size) throw new MoodleError("moodle", file.name);
    loaded.push({ filename: file.name, filepath: file.path, data });
  }
  return loaded;
}

async function upload(
  client: MoodleClient,
  files: readonly Upload[],
  onStep: (step: Step) => void,
): Promise<number> {
  if (!files.length) return client.emptyDraft();
  onStep({ kind: "upload", total: files.length });
  return client.upload(files);
}

async function draftAddress(client: MoodleClient, userId: number, itemId: number): Promise<string> {
  const answer = record(
    await client.call("core_files_get_files", {
      contextid: -1,
      component: "user",
      filearea: "draft",
      itemid: itemId,
      filepath: "/",
      filename: "",
      contextlevel: "user",
      instanceid: userId,
    }),
  );
  const marker = `/user/draft/${itemId}/`;
  for (const entry of list(answer["files"])) {
    const url = text(record(entry)["url"]);
    const at = url.indexOf(marker);
    if (at >= 0) return url.slice(0, at + marker.length);
  }
  throw new MoodleError("not-moodle");
}

async function read(deps: SendDeps, assignment: Assignment): Promise<SubmissionStatus> {
  return fetchSubmissionStatus(deps.client, assignment.id, { raw: true });
}

const unix = (value: string) => value.replace(/\r\n/g, "\n").trim();

/** Sends the user's changes without losing anything already handed in. */
export async function sendSubmission(
  deps: SendDeps,
  assignment: Assignment,
  seen: string,
  draft: Draft,
  onStep: (step: Step) => void = () => undefined,
): Promise<Outcome> {
  const { client } = deps;
  onStep({ kind: "check" });
  const before = await read(deps, assignment);
  const current = currentSubmission(assignment, before);
  if (fingerprint(current) !== seen) return { kind: "changed" };
  if (!before.lastAttempt?.canEdit) return { kind: "closed" };

  const contents = new Map<string, ArrayBuffer>();
  for (const file of draft.added) {
    if (await deps.vault.exists(file.path))
      contents.set(file.path, await deps.vault.read(file.path));
  }
  const plan = planSubmission(
    assignment,
    current,
    draft,
    (path) => contents.get(path)?.byteLength ?? null,
  );
  const problems = problemsOf(assignment, plan);
  if (problems.length) return { kind: "invalid", problems };

  const written =
    plan.text.mode === "write"
      ? await deps.render(plan.text.markdown, plan.text.source)
      : undefined;

  let filesItemId: number | undefined;
  if (assignment.files && (plan.filesChanged || plan.text.mode === "none")) {
    const kept = await download(client, plan.kept, onStep);
    const added = plan.added.map((file) => ({
      filename: file.moodleName,
      data: contents.get(file.path) ?? new ArrayBuffer(0),
    }));
    filesItemId = await upload(client, [...kept, ...added], onStep);
  }

  let sentText: { value: string; format: number; itemId: number } | undefined;
  if (assignment.onlineText) {
    if (written !== undefined) {
      sentText = { value: written, format: HTML, itemId: await client.emptyDraft() };
    } else if (plan.text.mode === "keep" && current?.text) {
      const embedded = await download(client, current.textFiles, onStep);
      const itemId = await upload(client, embedded, onStep);
      let value = current.text.value;
      if (embedded.length) {
        value = value.replaceAll(PLACEHOLDER, await draftAddress(client, deps.userId, itemId));
      }
      sentText = { value, format: current.text.format, itemId };
    } else {
      sentText = { value: "", format: HTML, itemId: await client.emptyDraft() };
    }
  }

  onStep({ kind: "check" });
  const latest = currentSubmission(assignment, await read(deps, assignment));
  if (fingerprint(latest) !== seen) return { kind: "changed" };

  onStep({ kind: "save" });
  let reasons: string[] = [];
  let failure: unknown;
  try {
    reasons = await saveSubmission(client, assignment.id, {
      ...(filesItemId === undefined ? {} : { filesItemId }),
      ...(sentText ? { text: sentText } : {}),
    });
  } catch (error) {
    failure = error;
  }

  onStep({ kind: "verify" });
  let after: SubmissionStatus;
  try {
    after = await read(deps, assignment);
  } catch {
    return { kind: "unconfirmed" };
  }
  const saved = currentSubmission(assignment, after);
  const untouched = fingerprint(saved) === seen;
  if (failure !== undefined && untouched) {
    throw failure instanceof Error ? failure : new MoodleError("offline");
  }
  if (reasons.length) return { kind: "rejected", reasons, untouched };

  const expectedFiles = [
    ...plan.kept,
    ...plan.added.map((file) => ({ name: file.moodleName, size: file.size ?? 0 })),
  ];
  const filesOk = !assignment.files || signature(saved?.files ?? []) === signature(expectedFiles);
  const savedText = saved?.text?.value ?? "";
  let textOk = true;
  if (written !== undefined) textOk = plainText(savedText) === plainText(written);
  else if (assignment.onlineText && plan.text.mode === "keep")
    textOk =
      unix(savedText) === unix(current?.text?.value ?? "") &&
      signature(saved?.textFiles ?? []) === signature(current?.textFiles ?? []);
  else if (assignment.onlineText) textOk = !plainText(savedText);
  const stateOk = saved?.state === (assignment.submissionDrafts ? "draft" : "submitted");
  return filesOk && textOk && stateOk ? { kind: "done", status: after } : { kind: "mismatch" };
}

async function confirmed(
  deps: SendDeps,
  assignment: Assignment,
  seen: string,
  write: () => Promise<string[]>,
  reached: (status: SubmissionStatus) => boolean,
): Promise<Outcome> {
  let reasons: string[] = [];
  let failure: unknown;
  try {
    reasons = await write();
  } catch (error) {
    failure = error;
  }
  let after: SubmissionStatus;
  try {
    after = await read(deps, assignment);
  } catch {
    return { kind: "unconfirmed" };
  }
  if (reached(after)) return { kind: "done", status: after };
  const untouched = fingerprint(currentSubmission(assignment, after)) === seen;
  if (failure !== undefined && untouched) {
    throw failure instanceof Error ? failure : new MoodleError("offline");
  }
  return reasons.length ? { kind: "rejected", reasons, untouched } : { kind: "mismatch" };
}

/** Turns the draft the user saw into the final submission. */
export async function sendForGrading(
  deps: SendDeps,
  assignment: Assignment,
  seen: string,
  accepted: boolean,
): Promise<Outcome> {
  const before = await read(deps, assignment);
  if (fingerprint(currentSubmission(assignment, before)) !== seen) return { kind: "changed" };
  if (!before.lastAttempt?.canSubmit) return { kind: "closed" };
  return confirmed(
    deps,
    assignment,
    seen,
    () => submitForGrading(deps.client, assignment.id, accepted),
    (after) => {
      if (currentSubmission(assignment, after)?.state === "submitted") return true;
      const waiting = after.lastAttempt?.membersToSubmit;
      return (
        assignment.teamSubmission &&
        assignment.requireAllMembers &&
        waiting !== undefined &&
        !waiting.includes(deps.userId) &&
        after.lastAttempt?.submission?.state === "submitted"
      );
    },
  );
}

/** Empties the submission the user saw. */
export async function takeBack(
  deps: SendDeps,
  assignment: Assignment,
  seen: string,
): Promise<Outcome> {
  const before = await read(deps, assignment);
  if (fingerprint(currentSubmission(assignment, before)) !== seen) return { kind: "changed" };
  if (!before.lastAttempt?.canEdit) return { kind: "closed" };
  return confirmed(
    deps,
    assignment,
    seen,
    () => removeSubmission(deps.client, deps.userId, assignment.id),
    (after) => {
      const left = currentSubmission(assignment, after);
      return !left || (!left.files.length && !left.text);
    },
  );
}
