import {
  currentSubmission,
  parseAssignments,
  parseSubmissionStatus,
  plainText,
  type Assignment,
} from "./assignments";
import type { MoodleClient } from "./client";
import { MoodleError } from "./errors";
import { flag, list, number, record, text } from "./parse";

/** An assignment with what grading needs to know beyond the shared description. */
export interface Gradable {
  readonly assignment: Assignment;
  /** Whether feedback comments are switched on. */
  readonly comments: boolean;
}

/** Someone who can be graded; with blind marking `name` is Moodle's alias. */
export interface Participant {
  readonly id: number;
  readonly name: string;
  readonly submitted: boolean;
  readonly needsGrading: boolean;
  readonly groupId: number;
  readonly groupName: string;
  /** The blind marking number, 0 without blind marking. */
  readonly blindId: number;
}

/** A stored grade: points or the 1-based scale position, null for none. */
export interface StoredGrade {
  readonly userId: number;
  readonly grade: number | null;
  readonly modified: number;
}

/** What Moodle holds for one participant, the comment exactly as stored. */
export interface Standing {
  readonly grade: number | null;
  readonly modified: number;
  readonly comment: string;
  /** The latest attempt, -1 when nothing was handed in. */
  readonly attempt: number;
  readonly submissionModified: number;
}

/** `advanced` is a rubric or guide; `unknown` when Moodle does not tell this role. */
export type Method = "simple" | "advanced" | "unknown";

/** What to write with `mod_assign_save_grade`. */
export interface GradeWrite {
  readonly assignmentId: number;
  readonly userId: number;
  /** null removes the grade. */
  readonly grade: number | null;
  readonly attempt: number;
  /** HTML; null when comments are switched off. */
  readonly comment: string | null;
}

const HTML = 1;

/** The assignments of `courseIds`, or of all courses. */
export async function fetchGradable(
  client: MoodleClient,
  courseIds: readonly number[] = [],
): Promise<Gradable[]> {
  const answer = await client.call("mod_assign_get_assignments", { courseids: courseIds });
  const commenting = new Set(
    list(record(answer)["courses"])
      .flatMap((course) => list(record(course)["assignments"]))
      .filter((entry) =>
        list(record(entry)["configs"]).some((value) => {
          const config = record(value);
          return (
            config["subtype"] === "assignfeedback" &&
            config["plugin"] === "comments" &&
            config["name"] === "enabled" &&
            flag(config["value"])
          );
        }),
      )
      .map((entry) => number(record(entry)["id"])),
  );
  return parseAssignments(answer).map((assignment) => ({
    assignment,
    comments: commenting.has(assignment.id),
  }));
}

/** Checks and reads the answer of `mod_assign_list_participants`. */
export function parseParticipants(value: unknown): Participant[] {
  if (!Array.isArray(value)) throw new MoodleError("not-moodle");
  return value.flatMap((item) => {
    const entry = record(item);
    const id = number(entry["id"]);
    if (!id) return [];
    return [
      {
        id,
        name: plainText(text(entry["fullname"])),
        submitted: flag(entry["submitted"]),
        needsGrading: flag(entry["requiregrading"]),
        groupId: number(entry["groupid"]),
        groupName: plainText(text(entry["groupname"])),
        blindId: Math.max(0, number(entry["recordid"])),
      },
    ];
  });
}

/** Everyone who can be graded in the assignment. */
export async function fetchParticipants(
  client: MoodleClient,
  assignmentId: number,
): Promise<Participant[]> {
  return parseParticipants(
    await client.call("mod_assign_list_participants", {
      assignid: assignmentId,
      groupid: 0,
      filter: "",
      includeenrolments: false,
    }),
  );
}

function stored(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const grade = number(value);
  return grade < 0 ? null : grade;
}

/** The stored grades of those who handed something in. */
export async function fetchGrades(
  client: MoodleClient,
  assignmentId: number,
): Promise<StoredGrade[]> {
  const answer = record(
    await client.call("mod_assign_get_grades", { assignmentids: [assignmentId] }),
  );
  if (!Array.isArray(answer["assignments"])) throw new MoodleError("not-moodle");
  return list(answer["assignments"]).flatMap((assignment) =>
    list(record(assignment)["grades"]).map((item) => {
      const entry = record(item);
      return {
        userId: number(entry["userid"]),
        grade: stored(entry["grade"]),
        modified: number(entry["timemodified"]),
      };
    }),
  );
}

/** What Moodle holds for `userId` right now. */
export async function fetchStanding(
  client: MoodleClient,
  assignment: Assignment,
  userId: number,
): Promise<Standing> {
  const answer = await client.call("mod_assign_get_submission_status", {
    assignid: assignment.id,
    userid: userId,
    moodlewssettingraw: true,
    moodlewssettingfileurl: false,
  });
  const status = parseSubmissionStatus(answer);
  const submission = currentSubmission(assignment, status);
  const handedIn = submission && submission.state !== "new" ? submission : null;
  let grade: { grade: number | null; modified: number } | undefined;
  const given = record(record(record(answer)["feedback"])["grade"]);
  if (number(given["id"])) {
    grade = { grade: stored(given["grade"]), modified: number(given["timemodified"]) };
  } else {
    grade = (await fetchGrades(client, assignment.id)).find((entry) => entry.userId === userId);
  }
  return {
    grade: grade?.grade ?? null,
    modified: grade?.modified ?? 0,
    comment: status.feedback?.comments?.value ?? "",
    attempt: submission?.attempt ?? -1,
    submissionModified: handedIn?.modified ?? 0,
  };
}

/** How the assignment is graded; only users who may edit the activity are told. */
export async function fetchMethod(client: MoodleClient, cmid: number): Promise<Method> {
  const module = record(record(await client.call("core_course_get_course_module", { cmid }))["cm"]);
  if (!("grade" in module)) return "unknown";
  const active = list(module["advancedgrading"]).some((entry) => text(record(entry)["method"]));
  return active ? "advanced" : "simple";
}

/** The words of a scale, first to last. */
export async function fetchScale(client: MoodleClient, scaleId: number): Promise<string[]> {
  const answer = await client.call("core_competency_get_scale_values", { scaleid: scaleId });
  if (!Array.isArray(answer)) throw new MoodleError("not-moodle");
  return answer.map((item) => plainText(text(record(item)["name"])));
}

/**
 * Stores one participant's grade and comment. Not for marking workflow, and with a rubric or
 * guide only while there is no grade: Moodle would delete it.
 */
export async function saveGrade(client: MoodleClient, write: GradeWrite): Promise<void> {
  await client.call("mod_assign_save_grade", {
    assignmentid: write.assignmentId,
    userid: write.userId,
    grade: write.grade ?? -1,
    attemptnumber: write.attempt,
    addattempt: false,
    workflowstate: "",
    applytoall: false,
    ...(write.comment === null
      ? {}
      : { plugindata: { assignfeedbackcomments_editor: { text: write.comment, format: HTML } } }),
  });
}
