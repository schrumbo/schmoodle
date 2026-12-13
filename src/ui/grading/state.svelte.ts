import { SvelteMap, SvelteSet } from "svelte/reactivity";
import { downloadRoot } from "../../core/files/course";
import { safeName } from "../../core/files/names";
import { drain } from "../../core/files/pool";
import {
  DraftStore,
  draftKey,
  NO_DRAFTS,
  parseDrafts,
  type Draft,
  type DraftFile,
} from "../../core/grading/drafts";
import { formatGrade, parseGrade } from "../../core/grading/grade";
import { publishDraft, type Change, type Outcome } from "../../core/grading/publish";
import {
  currentSubmission,
  fetchSubmissionStatus,
  type Assignment,
  type Submission,
  type SubmissionStatus,
} from "../../core/moodle/assignments";
import { MoodleError } from "../../core/moodle/errors";
import {
  fetchGradable,
  fetchGrades,
  fetchMethod,
  fetchParticipants,
  fetchScale,
  fetchStanding,
  saveGrade,
  type Method,
  type Participant,
  type Standing,
  type StoredGrade,
} from "../../core/moodle/grading";
import type { Account } from "../../core/session";
import { JsonFile } from "../../core/storage/json-file";
import { LOCALE, t, tn } from "../../i18n";
import { storeFiles, type MoodleFile as VaultFile } from "../courses/store-files";
import type { App } from "../state/app.svelte";
import { describe } from "../state/failure";
import type { Resource } from "../state/resource.svelte";

/** An assignment the user grades, with Moodle's counts. */
export interface ToGrade {
  readonly id: number;
  readonly courseId: number;
  readonly courseName: string;
  readonly name: string;
  readonly dueDate: number;
  readonly participants: number;
  readonly submitted: number;
  readonly needGrading: number;
}

/** Everything about one assignment but the single submissions. */
export interface AssignmentData {
  readonly assignment: Assignment;
  readonly comments: boolean;
  readonly method: Method;
  readonly scale: readonly string[];
  readonly participants: readonly Participant[];
  readonly grades: readonly StoredGrade[];
}

/** One participant as shown: the submission, and what Moodle holds for them and their team. */
export interface ParticipantData {
  readonly view: SubmissionStatus;
  readonly standings: Readonly<Record<string, Standing>>;
}

export type Filter = "todo" | "all" | "missing";

/** Why a draft is still here. */
export type Problem =
  | { readonly kind: "conflict"; readonly standings: Readonly<Record<string, Standing>> }
  | { readonly kind: "message"; readonly text: string };

const POOL = 4;

async function toGrade(app: App): Promise<ToGrade[]> {
  const { client } = app.required();
  const gradable = await fetchGradable(client);
  const found: ToGrade[] = [];
  const check = async ({ assignment }: (typeof gradable)[number]): Promise<boolean> => {
    const { gradingSummary: summary } = await fetchSubmissionStatus(client, assignment.id);
    if (!summary) return false;
    let needGrading = summary.needGrading;
    if (assignment.teamSubmission && summary.submitted) {
      const waiting = (await fetchParticipants(client, assignment.id)).filter(
        (each) => each.needsGrading,
      );
      needGrading = new SvelteSet(waiting.map((each) => each.groupId || -each.id)).size;
    }
    found.push({
      id: assignment.id,
      courseId: assignment.courseId,
      courseName: assignment.courseName,
      name: assignment.name,
      dueDate: assignment.dueDate,
      participants: summary.participants,
      submitted: summary.submitted,
      needGrading,
    });
    return true;
  };
  const first = [
    ...new SvelteMap(gradable.map((each) => [each.assignment.courseId, each])).values(),
  ];
  const graded = new SvelteSet<number>();
  const queue = [...first];
  await drain(
    () => queue.shift(),
    POOL,
    async (each) => {
      if (await check(each)) graded.add(each.assignment.courseId);
    },
  );
  const rest = gradable.filter(
    (each) => graded.has(each.assignment.courseId) && !first.includes(each),
  );
  await drain(
    () => rest.shift(),
    POOL,
    async (each) => void (await check(each)),
  );
  return found.sort(
    (a, b) =>
      Number(b.needGrading > 0) - Number(a.needGrading > 0) ||
      (a.dueDate || Infinity) - (b.dueDate || Infinity) ||
      a.name.localeCompare(b.name),
  );
}

/** The assignments the signed-in user grades. */
export function gradingList(app: App): Resource<ToGrade[]> {
  return app.resource("grading:list", () => toGrade(app));
}

const lookedUp = new WeakMap<Account, Resource<ToGrade[]>>();
let lookups = $state(0);

/**
 * Whether the signed-in user can grade anywhere. The list is created outside the caller's
 * reaction, because Svelte would not track state that a derived creates itself.
 */
export function teaches(app: App): boolean {
  const { account } = app;
  if (!account || lookups < 0) return false;
  const list = lookedUp.get(account);
  if (list) return (list.value?.length ?? 0) > 0;
  queueMicrotask(() => {
    if (app.account !== account || lookedUp.has(account)) return;
    const found = gradingList(app);
    lookedUp.set(account, found);
    void found.ensure();
    lookups += 1;
  });
  return false;
}

export function assignmentData(
  app: App,
  courseId: number,
  assignmentId: number,
): Resource<AssignmentData> {
  return app.resource(`grading:assignment:${assignmentId}`, async (client) => {
    const found = (await fetchGradable(client, [courseId])).find(
      (each) => each.assignment.id === assignmentId,
    );
    if (!found) throw new MoodleError("gone");
    const { assignment, comments } = found;
    const [participants, grades, method, scale] = await Promise.all([
      fetchParticipants(client, assignmentId),
      fetchGrades(client, assignmentId),
      fetchMethod(client, assignment.cmid),
      assignment.grade.kind === "scale"
        ? fetchScale(client, assignment.grade.scaleId).catch(() => [])
        : Promise.resolve([]),
    ]);
    return { assignment, comments, method, scale, participants, grades };
  });
}

/** The team of `userId`, or only them. */
export function membersOf(data: AssignmentData, userId: number): readonly number[] {
  const group = data.participants.find((each) => each.id === userId)?.groupId;
  if (!data.assignment.teamSubmission || !group) return [userId];
  return data.participants
    .filter((each) => each.groupId === group)
    .map((each) => each.id)
    .sort((a, b) => a - b);
}

/** Read one after another: Moodle fails when it creates a team's submission twice at once. */
export function participantData(
  app: App,
  data: AssignmentData,
  userId: number,
): Resource<ParticipantData> {
  const { assignment } = data;
  const members = membersOf(data, userId);
  return app.resource(`grading:participant:${assignment.id}:${userId}`, async (client) => {
    const view = await fetchSubmissionStatus(client, assignment.id, { userId });
    const standings: Record<string, Standing> = {};
    for (const id of members) standings[id] = await fetchStanding(client, assignment, id);
    return { view, standings };
  });
}

export class GradingState {
  drafts = $state.raw<Readonly<Record<string, Draft>>>({});
  ready = $state(false);
  filters = $state<Record<number, Filter>>({});
  /** Which assignments have submission copies in the vault. */
  copies = $state<Record<number, boolean>>({});
  selected = $state<Record<number, number>>({});
  problems = $state.raw<Readonly<Record<string, Problem>>>({});
  publishing = $state.raw<{ done: number; total: number } | null>(null);
  download = $state.raw<{ assignmentId: number; done: number; total: number } | null>(null);
  /** Assignments where Moodle turned out to keep its own grade, i.e. a rubric or guide. */
  private readonly rubrics = new SvelteSet<number>();
  private readonly verified = new SvelteSet<number>();
  private readonly store: DraftStore;
  private warned = false;
  private cancelled = false;
  /** Set to put the cursor into the grade field of the next participant shown. */
  focusGrade = false;

  constructor(private readonly app: App) {
    const file = new JsonFile<DraftFile>(
      app.host.dataFile("grading.json"),
      () => NO_DRAFTS,
      parseDrafts,
    );
    this.store = new DraftStore(file, app.required().owner);
    void this.store.load().then((account) => {
      this.drafts = { ...account.drafts, ...this.drafts };
      this.warned = account.warned;
      this.ready = true;
    });
  }

  method(data: AssignmentData): Method {
    return this.rubrics.has(data.assignment.id) ? "advanced" : data.method;
  }

  isVerified(assignmentId: number): boolean {
    return this.verified.has(assignmentId);
  }

  /** The draft that covers `userId`, their own before their team's. */
  draftOf(data: AssignmentData, userId: number): Draft | undefined {
    const first = membersOf(data, userId)[0] ?? userId;
    const id = data.assignment.id;
    return this.drafts[draftKey(id, userId)] ?? this.drafts[draftKey(id, first, true)];
  }

  draftsIn(assignmentId: number): Draft[] {
    return Object.values(this.drafts).filter((draft) => draft.assignmentId === assignmentId);
  }

  edit(
    data: AssignmentData,
    userId: number,
    standings: ParticipantData["standings"],
    change: { grade?: string | null; comment?: string | null; team?: boolean },
  ): void {
    const { assignment } = data;
    const members = membersOf(data, userId);
    const old = this.draftOf(data, userId);
    const exception = members.some((id) => this.drafts[draftKey(assignment.id, id)]);
    const team = change.team ?? old?.team ?? (members.length > 1 && !exception);
    const owner = team ? (members[0] ?? userId) : userId;
    const key = draftKey(assignment.id, owner, team);
    const shared = team ? this.drafts[key] : undefined;
    const bases = { ...old?.bases, ...shared?.bases };
    const draft: Draft = {
      courseId: assignment.courseId,
      assignmentId: assignment.id,
      userId: owner,
      grade: change.grade === undefined ? (old?.grade ?? shared?.grade ?? null) : change.grade,
      comment:
        change.comment === undefined ? joined(shared?.comment, old?.comment) : change.comment,
      team,
      bases: Object.fromEntries(
        (team ? members : [userId]).flatMap((id) => {
          const base = bases[id] ?? standings[id];
          return base ? [[id, base] as const] : [];
        }),
      ),
      savedAt: Date.now(),
    };
    const before = old && draftKey(assignment.id, old.userId, old.team);
    if (before && before !== key) this.forget(before);
    if (draft.grade === null && draft.comment === null) return this.forget(key);
    this.put(key, draft);
  }

  private put(key: string, draft: Draft): void {
    this.drafts = { ...this.drafts, [key]: draft };
    this.clearProblem(key);
    void this.store.put(draft).catch((error: unknown) => this.unsaved(error));
  }

  /** Drops what was published; what was typed meanwhile stays, on top of what Moodle holds now. */
  private settle(key: string, sent: Draft, standings: ParticipantData["standings"]): void {
    const current = this.drafts[key];
    if (current === sent) return this.forget(key);
    if (!current) return;
    const bases = Object.fromEntries(
      Object.entries(current.bases).map(([id, base]) => [id, standings[id] ?? base]),
    );
    this.put(key, { ...current, bases });
  }

  forget(key: string): void {
    this.drafts = Object.fromEntries(Object.entries(this.drafts).filter(([each]) => each !== key));
    this.clearProblem(key);
    void this.store.remove(key).catch((error: unknown) => this.unsaved(error));
  }

  /** Takes what Moodle holds now as the new starting point, so publishing overwrites it. */
  async keepMine(key: string): Promise<void> {
    const draft = this.drafts[key];
    const problem = this.problems[key];
    if (!draft || problem?.kind !== "conflict") return;
    const rebased = { ...draft, bases: { ...draft.bases, ...problem.standings } };
    this.drafts = { ...this.drafts, [key]: rebased };
    this.clearProblem(key);
    await this.store.put(rebased);
    await this.publish([key]);
  }

  publishAll(assignmentId: number): Promise<void> {
    return this.publish(
      this.draftsIn(assignmentId).map((each) => draftKey(assignmentId, each.userId, each.team)),
    );
  }

  /** Publishes the drafts `keys` of one assignment after one question naming all of them. */
  async publish(keys: readonly string[]): Promise<void> {
    if (this.publishing) return;
    const drafts = keys.flatMap((key) => this.drafts[key] ?? []);
    const first = drafts[0];
    if (!first) return;
    this.publishing = { done: 0, total: drafts.length };
    try {
      await this.send(first.courseId, first.assignmentId, drafts);
    } catch (error) {
      this.app.host.notice(describe(error, (reason) => this.app.report(reason)));
    } finally {
      this.publishing = null;
    }
  }

  private async send(courseId: number, assignmentId: number, drafts: Draft[]): Promise<void> {
    const { client } = this.app.required();
    const resource = assignmentData(this.app, courseId, assignmentId);
    await resource.refresh();
    const data = resource.value;
    if (!data || resource.error) {
      this.app.host.notice(resource.error || t("error.unexpected"));
      return;
    }
    const { assignment, scale, comments } = data;
    const name = (id: number) =>
      data.participants.find((each) => each.id === id)?.name ?? String(id);

    const jobs: { draft: Draft; change: Change; userIds: number[] }[] = [];
    const lines = [
      t("grading.confirm.course", { name: assignment.courseName }),
      t("grading.confirm.assignment", { name: assignment.name }),
    ];
    for (const draft of drafts) {
      const key = draftKey(assignmentId, draft.userId, draft.team);
      const userIds = draft.team ? [...membersOf(data, draft.userId)] : [draft.userId];
      let grade: number | null | undefined;
      if (draft.grade !== null) {
        const parsed = parseGrade(draft.grade, assignment.grade, scale.length);
        if (!parsed.ok) {
          this.fail(key, t("grading.badGrade"));
          continue;
        }
        grade = parsed.value;
      }
      const comment =
        draft.comment === null || !comments
          ? undefined
          : draft.comment.trim()
            ? await this.app.host.markdownToHtml(draft.comment, "")
            : "";
      jobs.push({
        draft,
        userIds,
        change: {
          ...(grade === undefined ? {} : { grade }),
          ...(comment === undefined ? {} : { comment }),
        },
      });
      const parts = [
        grade === undefined
          ? ""
          : grade === null
            ? t("grading.confirm.noGrade")
            : formatGrade(grade, assignment.grade, scale, LOCALE),
        comment === undefined
          ? ""
          : comment
            ? t("grading.confirm.comment", { text: excerpt(draft.comment ?? "") })
            : t("grading.confirm.noComment"),
      ];
      lines.push(`${userIds.map(name).join(", ")}: ${parts.filter(Boolean).join(" · ")}`);
    }
    if (!jobs.length) return;
    lines.push(t("grading.confirm.visible"));
    const sure = await this.app.host.confirm({
      title: tn("grading.confirm.title", jobs.length),
      lines,
      confirm: t("grading.confirm.yes"),
    });
    if (!sure) return;

    const graded = (draft: Draft) => Number(draft.bases[draft.userId]?.grade !== null);
    jobs.sort(
      (a, b) => graded(a.draft) - graded(b.draft) || Number(b.draft.team) - Number(a.draft.team),
    );
    let published = 0;
    this.publishing = { done: 0, total: jobs.length };
    for (const [index, { draft, change, userIds }] of jobs.entries()) {
      const key = draftKey(assignmentId, draft.userId, draft.team);
      const method = this.method(data);
      const outcome = await publishDraft(
        {
          read: (userId) => fetchStanding(client, assignment, userId),
          write: (write) => saveGrade(client, write),
        },
        {
          assignmentId,
          userIds,
          bases: draft.bases,
          change,
          comments,
          workflow: assignment.markingWorkflow,
          method,
          verified: this.verified.has(assignmentId),
        },
      );
      if (outcome.kind === "published") {
        published += 1;
        if (
          method === "unknown" &&
          Object.values(outcome.standings).some((s) => s.grade !== null)
        ) {
          this.verified.add(assignmentId);
        }
        this.settle(key, draft, outcome.standings);
        await this.apply(data, resource, outcome.standings);
      } else {
        this.note(data, key, outcome, name, method);
      }
      this.publishing = { done: index + 1, total: jobs.length };
    }
    const left = jobs.length - published;
    this.app.host.notice(
      [
        published ? tn("grading.published", published) : "",
        left ? tn("grading.notPublished", left) : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
    void gradingList(this.app).refresh();
  }

  private note(
    data: AssignmentData,
    key: string,
    outcome: Exclude<Outcome, { kind: "published" }>,
    name: (id: number) => string,
    method: Method,
  ): void {
    if (outcome.kind === "conflict") {
      this.problems = {
        ...this.problems,
        [key]: { kind: "conflict", standings: outcome.standings },
      };
    } else if (outcome.kind === "refused") {
      this.fail(key, t(`grading.refused.${outcome.reason}`));
    } else {
      if (outcome.reason === "not-taken" && method === "unknown") {
        this.rubrics.add(data.assignment.id);
      }
      const why =
        outcome.reason === "error"
          ? describe(outcome.error, (reason) => this.app.report(reason))
          : t(`grading.failed.${outcome.reason}`);
      const done = outcome.done.length
        ? t("grading.failed.partly", { names: outcome.done.map(name).join(", ") })
        : "";
      this.fail(key, [`${name(outcome.userId)}: ${why}`, done].filter(Boolean).join(" "));
    }
  }

  private async apply(
    data: AssignmentData,
    resource: Resource<AssignmentData>,
    standings: ParticipantData["standings"],
  ): Promise<void> {
    await resource.change((value) => ({
      ...value,
      participants: value.participants.map((each) =>
        standings[each.id] && standings[each.id]?.grade !== null
          ? { ...each, needsGrading: false }
          : each,
      ),
      grades: [
        ...value.grades.filter((entry) => !standings[entry.userId]),
        ...Object.entries(standings).map(([id, standing]) => ({
          userId: Number(id),
          grade: standing.grade,
          modified: standing.modified,
        })),
      ],
    }));
    for (const id of Object.keys(standings)) {
      const shown = participantData(this.app, data, Number(id));
      await shown.change((value) => ({
        ...value,
        standings: { ...value.standings, ...standings },
      }));
    }
  }

  private fail(key: string, text: string): void {
    this.problems = { ...this.problems, [key]: { kind: "message", text } };
  }

  private clearProblem(key: string): void {
    if (!(key in this.problems)) return;
    this.problems = Object.fromEntries(
      Object.entries(this.problems).filter(([each]) => each !== key),
    );
  }

  private unsaved(error: unknown): void {
    this.app.report(error);
    this.app.host.notice(t("grading.draftUnsaved"));
  }

  /** Where the local copies of this assignment's submissions go. */
  folder(assignment: Assignment): string {
    return [
      downloadRoot(this.app.settings.folder),
      safeName(assignment.courseName, "Course"),
      "Submissions",
      `${safeName([...assignment.name].slice(0, 80).join(""), "Assignment")} (${assignment.id})`,
    ].join("/");
  }

  private studentFolder(data: AssignmentData, participant: Participant): [string, string] {
    const { id, name, groupId, groupName, blindId } = participant;
    if (data.assignment.teamSubmission && groupId) {
      return [`g${groupId}`, safeName(`${groupName} (${groupId})`, `Group ${groupId}`)];
    }
    if (blindId) return [`b${blindId}`, safeName(name, `Participant ${blindId}`)];
    return [`u${id}`, safeName(`${name} (${id})`, String(id))];
  }

  /** Asks once, ever, before the first copy of other people's work lands in the vault. */
  private async agreed(): Promise<boolean> {
    if (this.warned) return true;
    const sure = await this.app.host.confirm({
      title: t("grading.personal.title"),
      lines: [
        t("grading.personal.text", { folder: downloadRoot(this.app.settings.folder) }),
        t("grading.personal.care"),
      ],
      confirm: t("grading.personal.confirm"),
    });
    if (!sure) return false;
    this.warned = true;
    await this.store.warn();
    return true;
  }

  private save(
    data: AssignmentData,
    participant: Participant,
    files: Submission["files"],
    wanted?: () => boolean,
  ) {
    const [id, folder] = this.studentFolder(data, participant);
    const stored = storeFiles(
      this.app,
      `${this.folder(data.assignment)}/${folder}`,
      files.map((file): VaultFile => ({
        key: `submission:${data.assignment.id}:${id}${file.path}${file.name}`,
        name: file.name,
        url: file.url,
        size: file.size,
        modified: file.modified,
        folders: file.path.split("/").filter(Boolean),
      })),
      { restore: true, ...(wanted ? { wanted } : {}) },
    );
    return stored.finally(() => this.lookForCopies(data.assignment));
  }

  /** Notes whether the vault holds copies of `assignment`, which offers removing them. */
  async lookForCopies(assignment: Assignment): Promise<void> {
    this.copies[assignment.id] = await this.app.host.vault.exists(this.folder(assignment));
  }

  /** Downloads one submitted file and opens it. */
  async openFile(
    data: AssignmentData,
    participant: Participant,
    file: Submission["files"][number],
  ): Promise<void> {
    if (!(await this.agreed())) return;
    const [saved] = await this.save(data, participant, [file]);
    if (saved?.path && saved.outcome !== "failed") await this.app.host.open(saved.path);
    else this.app.host.notice(saved?.error || t("error.unexpected"));
  }

  async downloadAll(data: AssignmentData): Promise<void> {
    if (this.download || !(await this.agreed())) return;
    const { client } = this.app.required();
    const { assignment } = data;
    const queue = [
      ...new SvelteMap(
        data.participants
          .filter((each) => each.submitted)
          .map((each) => [this.studentFolder(data, each)[0], each]),
      ).values(),
    ];
    const total = queue.length;
    let done = 0;
    let saved = 0;
    let failed = 0;
    this.cancelled = false;
    const wanted = () => !this.cancelled;
    this.download = { assignmentId: assignment.id, done, total };
    try {
      for (const participant of queue) {
        if (!wanted()) break;
        try {
          const status = await fetchSubmissionStatus(client, assignment.id, {
            userId: participant.id,
          });
          const submission = currentSubmission(assignment, status);
          const files = submission ? [...submission.files, ...submission.textFiles] : [];
          if (files.length) {
            for (const result of await this.save(data, participant, files, wanted)) {
              if (result.outcome === "failed") failed += 1;
              else if (result.outcome !== "skipped") saved += 1;
            }
          }
        } catch (error) {
          failed += 1;
          this.app.report(error);
        }
        this.download = { assignmentId: assignment.id, done: (done += 1), total };
      }
    } finally {
      this.download = null;
    }
    this.app.host.notice(
      [
        this.cancelled ? t("grading.downloadCancelled") : "",
        tn("grading.downloaded", saved),
        failed ? tn("grading.downloadFailed", failed) : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
  }

  cancelDownload(): void {
    this.cancelled = true;
  }

  async removeCopies(assignment: Assignment): Promise<void> {
    const folder = this.folder(assignment);
    const sure = await this.app.host.confirm({
      title: t("grading.remove.title"),
      lines: [t("grading.remove.text", { folder }), t("grading.remove.care")],
      confirm: t("grading.remove.confirm"),
      destructive: true,
    });
    if (sure) await this.app.host.vault.trash(folder);
    await this.lookForCopies(assignment);
  }
}

function joined(shared?: string | null, own?: string | null): string | null {
  const parts = [...new Set([shared, own].filter((part) => typeof part === "string"))];
  return parts.length ? parts.filter(Boolean).join("\n\n") : null;
}

function excerpt(markdown: string): string {
  const line = markdown.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

const STATE = Symbol("grading");

export function gradingState(app: App): GradingState {
  return app.feature(STATE, () => new GradingState(app));
}
