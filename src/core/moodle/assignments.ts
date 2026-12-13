import type { MoodleClient } from "./client";
import { MoodleError } from "./errors";
import type { Params } from "./params";
import { flag, list, number, record, text } from "./parse";

/** A file Moodle holds; `path` is its folder inside the area, usually `/`. */
export interface MoodleFile {
  readonly name: string;
  readonly path: string;
  readonly size: number;
  readonly url: string;
  readonly modified: number;
}

/** How an assignment is graded. */
export type GradeSetup =
  | { readonly kind: "none" }
  | { readonly kind: "points"; readonly max: number }
  | { readonly kind: "scale"; readonly scaleId: number };

/** Limits of the file submission plugin; `types` empty means any file. */
export interface FileRules {
  readonly maxFiles: number;
  readonly maxBytes: number;
  readonly types: readonly string[];
}

/** Limits of the online text plugin; `wordLimit` 0 means none. */
export interface TextRules {
  readonly wordLimit: number;
}

/** One assignment as `mod_assign_get_assignments` describes it, with the user's overrides. */
export interface Assignment {
  readonly id: number;
  readonly cmid: number;
  readonly courseId: number;
  readonly courseName: string;
  readonly courseShortName: string;
  readonly name: string;
  readonly allowFrom: number;
  readonly dueDate: number;
  readonly cutoffDate: number;
  readonly gradingDueDate: number;
  /** HTML; null while Moodle hides the description. */
  readonly intro: string | null;
  /** Extra instructions shown while submitting, HTML. */
  readonly activity: string;
  readonly attachments: readonly MoodleFile[];
  readonly grade: GradeSetup;
  readonly files: FileRules | null;
  readonly onlineText: TextRules | null;
  readonly submissionDrafts: boolean;
  readonly requiresStatement: boolean;
  /** HTML; empty unless `requiresStatement`. */
  readonly statement: string;
  readonly teamSubmission: boolean;
  readonly requireAllMembers: boolean;
  readonly preventNotInGroup: boolean;
  readonly blindMarking: boolean;
  readonly markingWorkflow: boolean;
  /** -1 means unlimited. */
  readonly maxAttempts: number;
  readonly timeLimit: number;
}

/** Moodle's submission states. */
export type SubmissionState = "new" | "draft" | "submitted" | "reopened";

/** One submission with what its plugins hold. */
export interface Submission {
  readonly id: number;
  readonly userId: number;
  readonly groupId: number;
  readonly attempt: number;
  readonly created: number;
  readonly modified: number;
  readonly state: SubmissionState;
  readonly files: readonly MoodleFile[];
  readonly text: { readonly value: string; readonly format: number } | null;
  /** Files embedded in the online text. */
  readonly textFiles: readonly MoodleFile[];
}

/** What graders see; Moodle only sends it to someone who can grade the assignment. */
export interface GradingSummary {
  readonly participants: number;
  readonly drafts: number;
  readonly submitted: number;
  readonly needGrading: number;
  readonly submissionsEnabled: boolean;
  readonly ungroupedWarning: string;
}

/** The current attempt of the user the status is about. */
export interface LastAttempt {
  readonly submission: Submission | null;
  readonly teamSubmission: Submission | null;
  readonly groupId: number;
  readonly membersToSubmit: readonly number[];
  readonly submissionsEnabled: boolean;
  readonly locked: boolean;
  readonly graded: boolean;
  /** Whether the signed-in user may edit. */
  readonly canEdit: boolean;
  readonly canSubmit: boolean;
  readonly extensionDueDate: number;
  readonly blindMarking: boolean;
  readonly gradingStatus: string;
}

/** A released grade and feedback. */
export interface Feedback {
  /** The stored grade: points, or the 1-based scale position; null if none. */
  readonly grade: number | null;
  /** The grade as Moodle words it, e.g. `85.00 / 100.00` or a scale value. */
  readonly gradeText: string;
  readonly gradedAt: number;
  readonly graderId: number;
  readonly comments: { readonly value: string; readonly format: number } | null;
  readonly files: readonly MoodleFile[];
}

/** An earlier attempt, newest first. */
export interface PreviousAttempt {
  readonly attempt: number;
  readonly submission: Submission | null;
  readonly grade: number | null;
}

/** The answer of `mod_assign_get_submission_status`. */
export interface SubmissionStatus {
  readonly gradingSummary: GradingSummary | null;
  readonly lastAttempt: LastAttempt | null;
  readonly feedback: Feedback | null;
  readonly previous: readonly PreviousAttempt[];
}

/** What to store with `mod_assign_save_submission`; `filesItemId` and `text.itemId` are draft areas. */
export interface SubmissionData {
  readonly filesItemId?: number;
  readonly text?: { readonly value: string; readonly format: number; readonly itemId: number };
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Moodle's formatted strings as plain text: no tags, entities resolved, one line. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
      if (!entity.startsWith("#")) return ENTITIES[entity.toLowerCase()] ?? whole;
      const code = Number(
        entity[1]?.toLowerCase() === "x" ? `0${entity.slice(1)}` : entity.slice(1),
      );
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function file(value: unknown): MoodleFile[] {
  const entry = record(value);
  const name = text(entry["filename"]);
  if (!name || name === ".") return [];
  return [
    {
      name,
      path: text(entry["filepath"]) || "/",
      size: number(entry["filesize"]),
      url: text(entry["fileurl"]),
      modified: number(entry["timemodified"]),
    },
  ];
}

function files(value: unknown): MoodleFile[] {
  return list(value).flatMap(file);
}

function config(configs: readonly unknown[], plugin: string, name: string): string {
  for (const value of configs) {
    const entry = record(value);
    if (
      entry["subtype"] === "assignsubmission" &&
      entry["plugin"] === plugin &&
      entry["name"] === name
    )
      return text(entry["value"]);
  }
  return "";
}

function gradeSetup(grade: number): GradeSetup {
  if (grade > 0) return { kind: "points", max: grade };
  return grade < 0 ? { kind: "scale", scaleId: -grade } : { kind: "none" };
}

function assignment(value: unknown, course: Readonly<Record<string, unknown>>): Assignment | null {
  const entry = record(value);
  const id = number(entry["id"]);
  if (!id) return null;
  const configs = list(entry["configs"]);
  const enabled = (plugin: string) => flag(config(configs, plugin, "enabled"));
  const courseShortName = plainText(text(course["shortname"]));
  return {
    id,
    cmid: number(entry["cmid"]),
    courseId: number(course["id"]),
    courseName: plainText(text(course["fullname"])) || courseShortName,
    courseShortName,
    name: plainText(text(entry["name"])),
    allowFrom: number(entry["allowsubmissionsfromdate"]),
    dueDate: number(entry["duedate"]),
    cutoffDate: number(entry["cutoffdate"]),
    gradingDueDate: number(entry["gradingduedate"]),
    intro: "intro" in entry ? text(entry["intro"]) : null,
    activity: text(entry["activity"]),
    attachments: [...files(entry["introattachments"]), ...files(entry["activityattachments"])],
    grade: gradeSetup(number(entry["grade"])),
    files:
      enabled("file") && !flag(entry["nosubmissions"])
        ? {
            maxFiles: number(config(configs, "file", "maxfilesubmissions")),
            maxBytes: number(config(configs, "file", "maxsubmissionsizebytes")),
            types: config(configs, "file", "filetypeslist")
              .split(/[\s,;:"']+/)
              .map((type) => type.replace("*.", ".").toLowerCase())
              .filter(Boolean),
          }
        : null,
    onlineText:
      enabled("onlinetext") && !flag(entry["nosubmissions"])
        ? {
            wordLimit: flag(config(configs, "onlinetext", "wordlimitenabled"))
              ? number(config(configs, "onlinetext", "wordlimit"))
              : 0,
          }
        : null,
    submissionDrafts: flag(entry["submissiondrafts"]),
    requiresStatement: flag(entry["requiresubmissionstatement"]),
    statement: text(entry["submissionstatement"]),
    teamSubmission: flag(entry["teamsubmission"]),
    requireAllMembers: flag(entry["requireallteammemberssubmit"]),
    preventNotInGroup: flag(entry["preventsubmissionnotingroup"]),
    blindMarking: flag(entry["blindmarking"]) && !flag(entry["revealidentities"]),
    markingWorkflow: flag(entry["markingworkflow"]),
    maxAttempts: number(entry["maxattempts"]),
    timeLimit: number(entry["timelimit"]),
  };
}

/** Checks and reads the answer of `mod_assign_get_assignments`. */
export function parseAssignments(value: unknown): Assignment[] {
  const answer = record(value);
  if (!Array.isArray(answer["courses"])) throw new MoodleError("not-moodle");
  return list(answer["courses"]).flatMap((entry) => {
    const course = record(entry);
    return list(course["assignments"]).flatMap((item) => assignment(item, course) ?? []);
  });
}

/** The assignments of `courseIds`, or of every course the user is enrolled in. */
export async function fetchAssignments(
  client: MoodleClient,
  courseIds: readonly number[] = [],
): Promise<Assignment[]> {
  return parseAssignments(
    await client.call("mod_assign_get_assignments", { courseids: courseIds }),
  );
}

const STATES: readonly SubmissionState[] = ["new", "draft", "submitted", "reopened"];

function editor(plugin: Readonly<Record<string, unknown>>, name: string) {
  for (const value of list(plugin["editorfields"])) {
    const field = record(value);
    if (field["name"] === name && text(field["text"]).trim()) {
      return { value: text(field["text"]), format: number(field["format"]) };
    }
  }
  return null;
}

function areaFiles(plugin: Readonly<Record<string, unknown>>, area: string): MoodleFile[] {
  return list(plugin["fileareas"]).flatMap((value) => {
    const entry = record(value);
    return entry["area"] === area ? files(entry["files"]) : [];
  });
}

function pluginOf(plugins: unknown, type: string): Readonly<Record<string, unknown>> {
  return record(list(plugins).find((plugin) => record(plugin)["type"] === type));
}

function submission(value: unknown): Submission | null {
  const entry = record(value);
  const id = number(entry["id"]);
  if (!id) return null;
  const onlineText = pluginOf(entry["plugins"], "onlinetext");
  return {
    id,
    userId: number(entry["userid"]),
    groupId: number(entry["groupid"]),
    attempt: number(entry["attemptnumber"]),
    created: number(entry["timecreated"]),
    modified: number(entry["timemodified"]),
    state: STATES.find((state) => state === entry["status"]) ?? "new",
    files: areaFiles(pluginOf(entry["plugins"], "file"), "submission_files"),
    text: editor(onlineText, "onlinetext"),
    textFiles: areaFiles(onlineText, "submissions_onlinetext"),
  };
}

function storedGrade(value: unknown): number | null {
  const stored = record(value)["grade"];
  if (stored === undefined || stored === null || stored === "") return null;
  const grade = number(stored);
  return grade < 0 ? null : grade;
}

function feedback(value: unknown): Feedback | null {
  if (value === undefined || value === null) return null;
  const entry = record(value);
  const grade = record(entry["grade"]);
  const comments = editor(pluginOf(entry["plugins"], "comments"), "comments");
  const attached = areaFiles(pluginOf(entry["plugins"], "file"), "feedback_files");
  const gradeText = plainText(text(entry["gradefordisplay"]));
  const result: Feedback = {
    grade: storedGrade(entry["grade"]),
    gradeText: gradeText === "-" ? "" : gradeText,
    gradedAt: number(entry["gradeddate"]),
    graderId: number(grade["grader"]),
    comments,
    files: attached,
  };
  return result.grade === null && !result.gradeText && !comments && !attached.length
    ? null
    : result;
}

/** Checks and reads the answer of `mod_assign_get_submission_status`. */
export function parseSubmissionStatus(value: unknown): SubmissionStatus {
  const answer = record(value);
  if (!("lastattempt" in answer) && !("gradingsummary" in answer) && !("warnings" in answer)) {
    throw new MoodleError("not-moodle");
  }
  const summary = "gradingsummary" in answer ? record(answer["gradingsummary"]) : null;
  const last = "lastattempt" in answer ? record(answer["lastattempt"]) : null;
  return {
    gradingSummary: summary && {
      participants: number(summary["participantcount"]),
      drafts: number(summary["submissiondraftscount"]),
      submitted: number(summary["submissionssubmittedcount"]),
      needGrading: number(summary["submissionsneedgradingcount"]),
      submissionsEnabled: flag(summary["submissionsenabled"]),
      ungroupedWarning: text(summary["warnofungroupedusers"]),
    },
    lastAttempt: last && {
      submission: submission(last["submission"]),
      teamSubmission: submission(last["teamsubmission"]),
      groupId: number(last["submissiongroup"]),
      membersToSubmit: list(last["submissiongroupmemberswhoneedtosubmit"]).map(number),
      submissionsEnabled: flag(last["submissionsenabled"]),
      locked: flag(last["locked"]),
      graded: flag(last["graded"]),
      canEdit: flag(last["canedit"]),
      canSubmit: flag(last["cansubmit"]),
      extensionDueDate: number(last["extensionduedate"]),
      blindMarking: flag(last["blindmarking"]),
      gradingStatus: text(last["gradingstatus"]),
    },
    feedback: feedback(answer["feedback"]),
    previous: list(answer["previousattempts"]).map((item) => {
      const entry = record(item);
      return {
        attempt: number(entry["attemptnumber"]),
        submission: submission(entry["submission"]),
        grade: storedGrade(entry["grade"]),
      };
    }),
  };
}

/**
 * Where `userId` (default: the signed-in user) stands. With `raw`, texts are exactly as stored,
 * with `@@PLUGINFILE@@` placeholders, so they can be saved again unchanged.
 */
export async function fetchSubmissionStatus(
  client: MoodleClient,
  assignmentId: number,
  options: { readonly userId?: number; readonly raw?: boolean } = {},
): Promise<SubmissionStatus> {
  const params: Params = {
    assignid: assignmentId,
    ...(options.userId ? { userid: options.userId } : {}),
    ...(options.raw ? { moodlewssettingraw: true, moodlewssettingfileurl: false } : {}),
  };
  return parseSubmissionStatus(await client.call("mod_assign_get_submission_status", params));
}

/** The submission that counts: the team's for team assignments, else the user's own. */
export function currentSubmission(
  assignment: Assignment,
  status: SubmissionStatus,
): Submission | null {
  const last = status.lastAttempt;
  if (!last) return null;
  return assignment.teamSubmission ? last.teamSubmission : last.submission;
}

function warnings(value: unknown): string[] {
  return list(value).map((item) => {
    const entry = record(item);
    const detail = plainText(text(entry["item"]));
    return detail || plainText(text(entry["message"])) || text(entry["warningcode"]);
  });
}

/** Replaces the current submission; returns Moodle's objections, none on success. */
export async function saveSubmission(
  client: MoodleClient,
  assignmentId: number,
  data: SubmissionData,
): Promise<string[]> {
  return warnings(
    await client.call("mod_assign_save_submission", {
      assignmentid: assignmentId,
      plugindata: {
        ...(data.filesItemId === undefined ? {} : { files_filemanager: data.filesItemId }),
        ...(data.text === undefined
          ? {}
          : {
              onlinetext_editor: {
                text: data.text.value,
                format: data.text.format,
                itemid: data.text.itemId,
              },
            }),
      },
    }),
  );
}

/** Turns a draft into the final submission; returns Moodle's objections. */
export async function submitForGrading(
  client: MoodleClient,
  assignmentId: number,
  acceptStatement: boolean,
): Promise<string[]> {
  return warnings(
    await client.call("mod_assign_submit_for_grading", {
      assignmentid: assignmentId,
      acceptsubmissionstatement: acceptStatement,
    }),
  );
}

/** Empties the current submission of `userId`; returns Moodle's objections. */
export async function removeSubmission(
  client: MoodleClient,
  userId: number,
  assignmentId: number,
): Promise<string[]> {
  const answer = record(
    await client.call("mod_assign_remove_submission", { userid: userId, assignid: assignmentId }),
  );
  const found = warnings(answer["warnings"]);
  return flag(answer["status"]) || found.length ? found : ["mod_assign_remove_submission"];
}
