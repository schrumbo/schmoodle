import type { Standing, Method, GradeWrite } from "../moodle/grading";
import { sameGrade } from "./grade";

/** Why Schmoodle will not write: it could destroy something, or Moodle must do it. */
export type Refusal = "workflow" | "advanced-graded" | "advanced-grade" | "unverified";

/** What a draft becomes in Moodle; `undefined` parts stay as they are. */
export interface Change {
  readonly grade?: number | null;
  /** HTML. */
  readonly comment?: string;
}

/** One draft ready to publish. */
export interface Job {
  readonly assignmentId: number;
  readonly userIds: readonly number[];
  readonly bases: Readonly<Record<string, Standing>>;
  readonly change: Change;
  readonly comments: boolean;
  readonly workflow: boolean;
  readonly method: Method;
  /** Whether a simple grade has already arrived in this assignment. */
  readonly verified: boolean;
}

export interface PublishDeps {
  read(userId: number): Promise<Standing>;
  write(write: GradeWrite): Promise<void>;
}

export type Outcome =
  | { readonly kind: "published"; readonly standings: Readonly<Record<string, Standing>> }
  | { readonly kind: "conflict"; readonly standings: Readonly<Record<string, Standing>> }
  | { readonly kind: "refused"; readonly reason: Refusal }
  | {
      /** `not-taken`: Moodle kept the old grade; `unconfirmed`: read back differs. */
      readonly kind: "failed";
      readonly reason: "not-taken" | "unconfirmed" | "error";
      readonly error?: unknown;
      readonly done: readonly number[];
      readonly userId: number;
    };

interface Target {
  readonly userId: number;
  readonly now: Standing;
  readonly grade: number | null;
  readonly comment: string;
}

const sameComment = (a: string, b: string) => a.trim() === b.trim();

function arrived(target: Target, standing: Standing, comments: boolean): boolean {
  return (
    sameGrade(standing.grade, target.grade) &&
    (!comments || sameComment(standing.comment, target.comment))
  );
}

function changed(now: Standing, base: Standing): boolean {
  return (
    now.modified !== base.modified ||
    !sameGrade(now.grade, base.grade) ||
    !sameComment(now.comment, base.comment) ||
    now.submissionModified !== base.submissionModified
  );
}

/** Why `target` must not be written, if anything speaks against it. */
export function refusal(
  job: Pick<Job, "method" | "verified" | "workflow">,
  now: Standing,
  grade: number | null,
): Refusal | null {
  if (job.workflow) return "workflow";
  if (job.method === "advanced") {
    if (now.grade !== null) return "advanced-graded";
    if (grade !== null) return "advanced-grade";
  }
  if (job.method === "unknown" && !job.verified && now.grade !== null) return "unverified";
  return null;
}

/**
 * Writes a draft to everyone it applies to. Nothing is written when someone's grade changed in
 * Moodle meanwhile or a write could destroy data; success only counts after reading it back.
 * Running it again after a partial failure skips what already arrived.
 */
export async function publishDraft(deps: PublishDeps, job: Job): Promise<Outcome> {
  const targets: Target[] = [];
  const conflicts: Record<string, Standing> = {};
  const standings: Record<string, Standing> = {};
  const done: number[] = [];
  let userId = job.userIds[0] ?? 0;
  try {
    for (userId of job.userIds) {
      const now = await deps.read(userId);
      const target: Target = {
        userId,
        now,
        grade: job.change.grade === undefined ? now.grade : job.change.grade,
        comment: job.change.comment ?? now.comment,
      };
      standings[userId] = now;
      if (arrived(target, now, job.comments)) continue;
      const base = job.bases[userId];
      if (!base || changed(now, base)) conflicts[userId] = now;
      targets.push(target);
    }
    if (Object.keys(conflicts).length) return { kind: "conflict", standings };
    for (const target of targets) {
      const reason = refusal(job, target.now, target.grade);
      if (reason) return { kind: "refused", reason };
    }
    for (const target of targets) {
      userId = target.userId;
      await deps.write({
        assignmentId: job.assignmentId,
        userId,
        grade: target.grade,
        attempt: target.now.attempt,
        comment: job.comments ? target.comment : null,
      });
      const after = await deps.read(userId);
      standings[userId] = after;
      if (!arrived(target, after, job.comments)) {
        const kept = !sameGrade(after.grade, target.grade);
        return { kind: "failed", reason: kept ? "not-taken" : "unconfirmed", done, userId };
      }
      done.push(userId);
    }
    return { kind: "published", standings };
  } catch (error) {
    return { kind: "failed", reason: "error", error, done, userId };
  }
}
