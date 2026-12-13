import { fetchAssignments, fetchSubmissionStatus, type Assignment } from "../moodle/assignments";
import { fetchActionEvents, type ActionEvent } from "../moodle/calendar";
import type { MoodleClient } from "../moodle/client";
import { MoodleError } from "../moodle/errors";
import { situation, type Block } from "./situation";

/** One assignment the user hands in, as the start page needs it. */
export interface TodoItem {
  readonly id: number;
  readonly courseId: number;
  readonly courseName: string;
  readonly name: string;
  readonly due: number;
  readonly allowFrom: number;
  readonly done: boolean;
  readonly draft: boolean;
  readonly late: boolean;
  readonly canEdit: boolean;
  readonly canSubmit: boolean;
  readonly blocked: Block | null;
  readonly gradedAt: number;
  readonly gradeText: string;
  readonly hasComments: boolean;
}

/** Everything the start page shows; plain data, so it can be cached. */
export interface Overview {
  readonly items: readonly TodoItem[];
  readonly events: readonly ActionEvent[];
  /** The user grades in at least one course. */
  readonly grades: boolean;
  /** Assignments whose state Moodle would not tell. */
  readonly unchecked: number;
}

/** The start page's lists, each sorted by urgency. */
export interface Buckets {
  readonly next: TodoItem | null;
  readonly overdue: readonly TodoItem[];
  readonly soon: readonly TodoItem[];
  readonly later: readonly TodoItem[];
  readonly closed: readonly TodoItem[];
  readonly graded: readonly TodoItem[];
  readonly handedIn: number;
}

const DAY = 86_400;
const SOON = 7 * DAY;
const RECENT = 30 * DAY;
const OLD = 120 * DAY;
const PARALLEL = 6;

async function pooled<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
}

function relevant(assignment: Assignment, now: number): boolean {
  const online = assignment.files || assignment.onlineText;
  if (!online && assignment.grade.kind === "none") return false;
  const end = Math.max(assignment.dueDate, assignment.cutoffDate);
  return !end || end > now - OLD;
}

/** Loads the start page for `userId`; assignments the user grades are left out. */
export async function loadOverview(
  client: MoodleClient,
  userId: number,
  now: number,
): Promise<Overview> {
  const assignments = (await fetchAssignments(client)).filter((entry) => relevant(entry, now));
  const items: TodoItem[] = [];
  const graded = new Set<number>();
  let unchecked = 0;

  const check = async (assignment: Assignment) => {
    let status;
    try {
      status = await fetchSubmissionStatus(client, assignment.id);
    } catch (error) {
      if (!(error instanceof MoodleError)) throw error;
      if (error.kind === "offline" || error.kind === "key-invalid") throw error;
      unchecked += 1;
      return;
    }
    if (status.gradingSummary) {
      graded.add(assignment.courseId);
      return;
    }
    const found = situation(assignment, status, userId, now);
    const online = Boolean(assignment.files || assignment.onlineText);
    items.push({
      id: assignment.id,
      courseId: assignment.courseId,
      courseName: assignment.courseName,
      name: assignment.name,
      due: found.due,
      allowFrom: assignment.allowFrom,
      done: found.done,
      draft: found.state === "draft",
      late: found.late,
      canEdit: found.canEdit,
      canSubmit: found.canSubmit,
      blocked: online ? found.blocked : "no-online",
      gradedAt: status.feedback?.gradedAt ?? 0,
      gradeText: status.feedback?.gradeText ?? "",
      hasComments: Boolean(status.feedback?.comments || status.feedback?.files.length),
    });
  };

  const firsts = new Map<number, Assignment>();
  for (const entry of assignments) {
    if (!firsts.has(entry.courseId)) firsts.set(entry.courseId, entry);
  }
  await pooled([...firsts.values()], check);
  await pooled(
    assignments.filter(
      (entry) => firsts.get(entry.courseId) !== entry && !graded.has(entry.courseId),
    ),
    check,
  );

  let events: ActionEvent[] = [];
  try {
    events = (await fetchActionEvents(client, now - DAY, now + 60 * DAY)).filter(
      (event) => event.module !== "assign",
    );
  } catch (error) {
    if (!(error instanceof MoodleError)) throw error;
    if (error.kind === "offline" || error.kind === "key-invalid") throw error;
  }
  return { items, events, grades: graded.size > 0, unchecked };
}

const byDue = (a: TodoItem, b: TodoItem) =>
  (a.due || Infinity) - (b.due || Infinity) || a.name.localeCompare(b.name);

/** Sorts `items` into what the start page shows at `now` (Unix seconds). */
export function buckets(items: readonly TodoItem[], now: number): Buckets {
  const actionable = (item: TodoItem) => item.canEdit || item.canSubmit;
  const open = (item: TodoItem) =>
    actionable(item) ||
    item.blocked === "not-open" ||
    item.blocked === "no-group" ||
    item.blocked === "timed";
  const todo = items.filter((item) => !item.done && !item.gradedAt && item.blocked !== "no-online");
  const overdue = todo
    .filter((item) => item.due && item.due < now && open(item))
    .sort((a, b) => byDue(b, a));
  const soon = todo
    .filter((item) => item.due >= now && item.due <= now + SOON && open(item))
    .sort(byDue);
  const later = todo
    .filter((item) => (!item.due || item.due > now + SOON) && open(item))
    .sort(byDue);
  return {
    next: overdue.find(actionable) ?? soon.find(actionable) ?? later.find(actionable) ?? null,
    overdue,
    soon,
    later,
    closed: todo
      .filter((item) => item.due && item.due < now && item.due > now - RECENT && !open(item))
      .sort((a, b) => byDue(b, a)),
    graded: items
      .filter((item) => item.gradedAt && item.gradedAt > now - RECENT)
      .sort((a, b) => b.gradedAt - a.gradedAt),
    handedIn: items.filter((item) => item.done).length,
  };
}
