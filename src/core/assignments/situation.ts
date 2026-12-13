import {
  currentSubmission,
  type Assignment,
  type SubmissionState,
  type SubmissionStatus,
} from "../moodle/assignments";

/** Why the submission cannot be changed. */
export type Block =
  "no-online" | "timed" | "locked" | "not-open" | "no-group" | "closed" | "submitted" | "refused";

/** Where the user stands with one assignment and what is possible now. */
export interface Situation {
  readonly state: SubmissionState;
  /** Handed in, or the user's part of a team hand-in is done. */
  readonly done: boolean;
  /** Team members who still have to press submit. */
  readonly waiting: number;
  readonly canEdit: boolean;
  /** Whether a saved draft can be submitted for grading now. */
  readonly canSubmit: boolean;
  readonly canRemove: boolean;
  readonly blocked: Block | null;
  /** The deadline that applies to this user, extension included; 0 if none. */
  readonly due: number;
  readonly extended: boolean;
  readonly late: boolean;
  readonly submittedAt: number;
}

/** `now` in Unix seconds. */
export function situation(
  assignment: Assignment,
  status: SubmissionStatus,
  userId: number,
  now: number,
): Situation {
  const last = status.lastAttempt;
  const submission = currentSubmission(assignment, status);
  const state = submission?.state ?? "new";
  const online = Boolean(assignment.files || assignment.onlineText);
  const due = last?.extensionDueDate || assignment.dueDate;
  const waiting =
    assignment.teamSubmission && assignment.requireAllMembers && state === "draft"
      ? (last?.membersToSubmit.length ?? 0)
      : 0;
  const ownPartDone = waiting > 0 && !last?.membersToSubmit.includes(userId);
  const done = state === "submitted" || ownPartDone;
  const canEdit = Boolean(last?.canEdit) && online && !assignment.timeLimit;
  const canSubmit =
    Boolean(last?.canSubmit) &&
    assignment.submissionDrafts &&
    state === "draft" &&
    !ownPartDone &&
    !assignment.timeLimit;
  const hasContent = Boolean(submission && (submission.files.length || submission.text));

  const blocked = (): Block => {
    if (!online) return "no-online";
    if (assignment.timeLimit) return "timed";
    if (!last) return "refused";
    if (!last.submissionsEnabled) return "no-online";
    if (last.locked) return "locked";
    if (assignment.allowFrom > now) return "not-open";
    if (assignment.teamSubmission && assignment.preventNotInGroup && !last.groupId)
      return "no-group";
    const end = assignment.cutoffDate && Math.max(assignment.cutoffDate, last.extensionDueDate);
    if (end && end < now) return "closed";
    if (assignment.submissionDrafts && state === "submitted") return "submitted";
    return "refused";
  };

  return {
    state,
    done,
    waiting,
    canEdit,
    canSubmit,
    canRemove: canEdit && hasContent && (state === "draft" || state === "submitted"),
    blocked: canEdit ? null : blocked(),
    due,
    extended: Boolean(last?.extensionDueDate),
    late: state === "submitted" && due > 0 && (submission?.modified ?? 0) > due,
    submittedAt: state === "submitted" ? (submission?.modified ?? 0) : 0,
  };
}
