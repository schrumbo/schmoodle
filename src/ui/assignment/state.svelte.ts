import { Drafts, followRename, type OwnDrafts } from "../../core/assignments/drafts";
import { safeName } from "../../core/files/names";
import { storeFiles, type MoodleFile as StoredFile } from "../courses/store-files";
import { loadOverview } from "../../core/assignments/overview";
import {
  fileKey,
  hasChanges,
  NO_CHANGES,
  planSubmission,
  type Draft,
  type Plan,
} from "../../core/assignments/plan";
import {
  fingerprint,
  sendForGrading,
  sendSubmission,
  takeBack,
  type Outcome,
  type SendDeps,
  type Step,
} from "../../core/assignments/submit";
import {
  currentSubmission,
  fetchAssignments,
  fetchSubmissionStatus,
  type Assignment,
  type MoodleFile,
  type SubmissionStatus,
} from "../../core/moodle/assignments";
import { MoodleError } from "../../core/moodle/errors";
import { t, tn } from "../../i18n";
import type { Question } from "../host";
import { dateTime, relative } from "../lib/format";
import type { App } from "../state/app.svelte";
import { describe } from "../state/failure";
import { describeProblem } from "./problems";

export const courseResource = (app: App, courseId: number) =>
  app.resource(`assignments:course:${courseId}`, (client) => fetchAssignments(client, [courseId]));

export const statusResource = (app: App, assignmentId: number) =>
  app.resource(`assignments:status:${assignmentId}`, (client) =>
    fetchSubmissionStatus(client, assignmentId),
  );

export const overviewResource = (app: App) =>
  app.resource("assignments:overview", (client, account) =>
    loadOverview(client, account.userId, Math.floor(Date.now() / 1000)),
  );

/** What the page says after a write. */
export interface Message {
  readonly kind: "done" | "failed";
  readonly text: string;
}

async function again(resource: { readonly busy: boolean; refresh(): Promise<void> }) {
  if (resource.busy) await resource.refresh();
  await resource.refresh();
}

/** One assignment's unsent changes and running write; outlives the page. */
export class Editor {
  draft = $state.raw<Draft>(NO_CHANGES);
  open = $state(false);
  loaded = $state(false);
  busy = $state(false);
  step = $state.raw<Step | null>(null);
  message = $state.raw<Message | null>(null);
  /** Vault sizes of the chosen files; null for one that is gone. */
  sizes = $state.raw<Readonly<Record<string, number | null>>>({});
  private pending: Draft | null = null;
  private writing = false;
  private asking = false;

  constructor(
    private readonly app: App,
    private readonly drafts: Drafts,
    private readonly owner: string,
    private readonly assignmentId: number,
  ) {}

  restore(own: OwnDrafts): void {
    if (this.loaded) return;
    this.draft = own[this.assignmentId] ?? NO_CHANGES;
    this.loaded = true;
  }

  change(draft: Draft): void {
    this.draft = draft;
    this.message = null;
    this.persist();
  }

  private persist(): void {
    this.pending = this.draft;
    if (!this.writing) void this.flush();
  }

  private async flush(): Promise<void> {
    this.writing = true;
    try {
      for (let draft = this.pending; draft; draft = this.pending) {
        this.pending = null;
        await this.drafts.save(this.owner, this.assignmentId, draft);
      }
    } catch (error) {
      this.fail(error);
    } finally {
      this.writing = false;
    }
  }

  /** Keeps the chosen files when the user renames them. */
  follow(from: string, to: string): void {
    this.draft = followRename(this.draft, from, to);
    if (this.pending) this.pending = followRename(this.pending, from, to);
    this.measure().catch((error: unknown) => this.app.report(error));
  }

  /** Reads the sizes of the chosen files again. */
  async measure(): Promise<void> {
    const found: Record<string, number | null> = {};
    for (const { path } of this.draft.added) {
      const data = (await this.app.host.vault.exists(path))
        ? await this.app.host.vault.read(path).catch(() => null)
        : null;
      found[path] = data?.byteLength ?? null;
    }
    this.sizes = found;
  }

  plan(assignment: Assignment, status: SubmissionStatus): Plan {
    const known = this.sizes;
    return planSubmission(assignment, currentSubmission(assignment, status), this.draft, (path) =>
      path in known ? (known[path] ?? null) : 0,
    );
  }

  add(assignment: Assignment, status: SubmissionStatus, path: string, size: number): void {
    if (this.draft.added.some((file) => file.path === path)) return;
    const name = path.slice(path.lastIndexOf("/") + 1);
    const single = assignment.files?.maxFiles === 1;
    const current = currentSubmission(assignment, status)?.files ?? [];
    this.sizes = { ...this.sizes, [path]: size };
    this.change({
      ...this.draft,
      added: single ? [{ path, name }] : [...this.draft.added, { path, name }],
      removed: single ? current.map(fileKey) : this.draft.removed,
    });
  }

  discard(): void {
    this.change(NO_CHANGES);
  }

  private deps(): SendDeps {
    const { client, account } = this.app.required();
    return {
      client,
      userId: account.userId,
      vault: this.app.host.vault,
      render: (markdown, source) => this.app.host.markdownToHtml(markdown, source),
    };
  }

  private async ask(question: () => Promise<boolean>): Promise<boolean> {
    if (this.busy || this.asking) return false;
    this.asking = true;
    try {
      return await question();
    } finally {
      this.asking = false;
    }
  }

  private heading(assignment: Assignment, status: SubmissionStatus): string[] {
    const due = status.lastAttempt?.extensionDueDate || assignment.dueDate;
    return [
      t("assignment.askCourse", { name: assignment.courseName }),
      t("assignment.askName", { name: assignment.name }),
      due
        ? t("assignment.askDue", { date: dateTime(due), relative: relative(due) })
        : t("assignment.askNoDue"),
      ...(due && due * 1000 < Date.now() ? [t("assignment.askLate")] : []),
    ];
  }

  private uploadQuestion(assignment: Assignment, status: SubmissionStatus): Question {
    const plan = this.plan(assignment, status);
    const names = [
      ...plan.kept.map((file) => file.name),
      ...plan.added.map((file) => file.moodleName),
    ];
    const replaced = plan.added.filter((file) => file.replaces).map((file) => file.moodleName);
    const deleted = plan.removed.filter((file) => !replaced.includes(file.name));
    const overwrites = plan.textChanged && Boolean(currentSubmission(assignment, status)?.text);
    let textLine = t("assignment.askTextKept");
    if (plan.text.mode === "write") textLine = tn("assignment.askText", plan.words);
    else if (plan.text.mode === "none") textLine = t("assignment.askTextGone");
    return {
      title: t("assignment.askUpload"),
      confirm: t("assignment.askUploadYes"),
      lines: [
        ...this.heading(assignment, status),
        ...(assignment.files
          ? [t("assignment.askFiles", { names: names.join(", ") || t("assignment.noFiles") })]
          : []),
        ...(deleted.length
          ? [t("assignment.askRemoved", { names: deleted.map((f) => f.name).join(", ") })]
          : []),
        ...(replaced.length ? [t("assignment.askReplaced", { names: replaced.join(", ") })] : []),
        ...(overwrites && plan.text.mode === "write" ? [t("assignment.askTextReplaces")] : []),
        ...(assignment.onlineText && (plan.textChanged || plan.text.mode === "keep")
          ? [textLine]
          : []),
        t(assignment.submissionDrafts ? "assignment.askIsDraft" : "assignment.askHandsIn"),
        ...(assignment.teamSubmission ? [t("assignment.askTeam")] : []),
      ],
    };
  }

  async upload(assignment: Assignment, status: SubmissionStatus): Promise<void> {
    const yes = await this.ask(async () => {
      await this.measure();
      return this.app.host.confirm(this.uploadQuestion(assignment, status));
    });
    if (!yes) return;
    const seen = fingerprint(currentSubmission(assignment, status));
    const draft = this.draft;
    await this.write(assignment, async () => {
      const outcome = await sendSubmission(this.deps(), assignment, seen, draft, (step) => {
        this.step = step;
      });
      if (outcome.kind === "done") {
        this.change(NO_CHANGES);
        this.open = false;
      }
      return this.say(
        assignment,
        outcome,
        t(assignment.submissionDrafts ? "assignment.doneDraft" : "assignment.doneSubmitted"),
      );
    });
  }

  async submit(assignment: Assignment, status: SubmissionStatus, accepted: boolean) {
    const current = currentSubmission(assignment, status);
    const files = current?.files.map((file) => file.name).join(", ");
    const unsent = hasChanges(this.draft);
    const question = {
      title: t("assignment.askSubmit"),
      confirm: t("assignment.askSubmitYes"),
      lines: [
        ...this.heading(assignment, status),
        ...(files ? [t("assignment.askFiles", { names: files })] : []),
        ...(unsent ? [t("assignment.askUnsent")] : []),
        t("assignment.askFinal"),
        ...(assignment.teamSubmission ? [t("assignment.askTeam")] : []),
      ],
    };
    if (!(await this.ask(() => this.app.host.confirm(question)))) return;
    await this.write(assignment, async () => {
      const outcome = await sendForGrading(this.deps(), assignment, fingerprint(current), accepted);
      return this.say(assignment, outcome, t("assignment.doneSubmitted"));
    });
  }

  async remove(assignment: Assignment, status: SubmissionStatus): Promise<void> {
    const current = currentSubmission(assignment, status);
    const files = current?.files.map((file) => file.name).join(", ");
    const question = {
      title: t("assignment.askRemove"),
      confirm: t("assignment.askRemoveYes"),
      destructive: true,
      lines: [
        t("assignment.askCourse", { name: assignment.courseName }),
        t("assignment.askName", { name: assignment.name }),
        ...(files ? [t("assignment.askRemoved", { names: files })] : []),
        ...(current?.text ? [t("assignment.askTextGone")] : []),
        ...(assignment.teamSubmission ? [t("assignment.askTeam")] : []),
      ],
    };
    if (!(await this.ask(() => this.app.host.confirm(question)))) return;
    await this.write(assignment, async () => {
      const outcome = await takeBack(this.deps(), assignment, fingerprint(current));
      return this.say(assignment, outcome, t("assignment.doneRemoved"));
    });
  }

  private say(assignment: Assignment, outcome: Outcome, done: string): Message {
    const failed = (text: string): Message => ({ kind: "failed", text });
    switch (outcome.kind) {
      case "done":
        return { kind: "done", text: done };
      case "changed":
        return failed(t("assignment.changed"));
      case "closed":
        return failed(t("assignment.closedNow"));
      case "rejected":
        return failed(
          `${t("assignment.rejected", { reasons: outcome.reasons.join(" ") })} ${t(
            outcome.untouched ? "assignment.rejectedUntouched" : "assignment.rejectedPartly",
          )}`,
        );
      case "mismatch":
        return failed(t("assignment.mismatch"));
      case "unconfirmed":
        return failed(t("assignment.unconfirmed"));
      case "invalid":
        return failed(
          outcome.problems.map((problem) => describeProblem(assignment, problem)).join(" "),
        );
    }
  }

  private async write(assignment: Assignment, work: () => Promise<Message>): Promise<void> {
    this.busy = true;
    this.message = null;
    try {
      this.message = await work();
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy = false;
      this.step = null;
    }
    if (this.app.account) {
      void again(statusResource(this.app, assignment.id));
      void again(overviewResource(this.app));
    }
  }

  private fail(error: unknown): void {
    if (error instanceof MoodleError && error.kind === "key-invalid") {
      void this.app.expire();
      return;
    }
    const reason = describe(error, (cause) => this.app.report(cause));
    this.message = { kind: "failed", text: t("assignment.failed", { reason }) };
  }
}

const stores = new WeakMap<App, Drafts>();

function draftsOf(app: App): Drafts {
  const known = stores.get(app);
  if (known) return known;
  const drafts = new Drafts(app.host.dataFile("assignment-drafts.json"));
  stores.set(app, drafts);
  app.host.onRename((from, to) => {
    if (app.account) assignmentsOf(app).follow(from, to);
    drafts.rename(from, to).catch((error: unknown) => app.report(error));
  });
  return drafts;
}

/** Editors and downloads of the signed-in account. */
export class Assignments {
  private readonly drafts: Drafts;
  private readonly editors: Record<number, Editor> = {};
  /** Addresses of files being saved. */
  saving = $state.raw<readonly string[]>([]);

  constructor(private readonly app: App) {
    this.drafts = draftsOf(app);
  }

  follow(from: string, to: string): void {
    for (const editor of Object.values(this.editors)) editor.follow(from, to);
  }

  editor(assignmentId: number): Editor {
    const { owner } = this.app.required();
    const editor = (this.editors[assignmentId] ??= new Editor(
      this.app,
      this.drafts,
      owner,
      assignmentId,
    ));
    void this.drafts
      .load(owner)
      .then((own) => editor.restore(own))
      .catch((error: unknown) => this.app.report(error));
    return editor;
  }

  private folderOf(assignment: Assignment): string {
    return [
      this.app.settings.folder,
      safeName(assignment.courseName, assignment.courseShortName),
      safeName(assignment.name, String(assignment.id)),
    ].join("/");
  }

  /** Puts a Moodle file into the vault and opens it where Obsidian can. */
  async keep(assignment: Assignment, file: MoodleFile): Promise<void> {
    if (this.saving.includes(file.url)) return;
    this.saving = [...this.saving, file.url];
    try {
      const [saved] = await storeFiles(this.app, this.folderOf(assignment), [kept(file)], {
        restore: true,
      });
      if (!saved?.path) {
        if (saved?.error) this.app.host.notice(saved.error);
        return;
      }
      const path = saved.path;
      this.app.host.notice(t("assignment.saved", { path }));
      if (/\.(md|pdf|png|jpe?g|gif|svg|webp|mp3|wav|m4a|mp4|webm|canvas)$/i.test(path)) {
        await this.app.host.open(path);
      }
    } catch (error) {
      if (error instanceof MoodleError && error.kind === "key-invalid") await this.app.expire();
      else this.app.host.notice(describe(error, (cause) => this.app.report(cause)));
    } finally {
      this.saving = this.saving.filter((url) => url !== file.url);
    }
  }
}

function kept(file: MoodleFile): StoredFile {
  return {
    key: file.url.split("?")[0] ?? file.url,
    name: file.name,
    url: file.url,
    size: file.size,
    modified: file.modified,
    folders: file.path.split("/").filter(Boolean),
  };
}

const ASSIGNMENTS = Symbol("assignments");

export const assignmentsOf = (app: App) => app.feature(ASSIGNMENTS, () => new Assignments(app));
