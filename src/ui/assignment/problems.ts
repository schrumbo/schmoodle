import { typeList } from "../../core/assignments/checks";
import type { Problem } from "../../core/assignments/plan";
import type { Assignment } from "../../core/moodle/assignments";
import { t, tn } from "../../i18n";
import { fileSize } from "../lib/format";

/** Why something cannot be sent, in words. */
export function describeProblem(assignment: Assignment, problem: Problem): string {
  switch (problem.kind) {
    case "unchanged":
      return t("assignment.problemUnchanged");
    case "empty":
      return t("assignment.problemEmpty");
    case "too-many":
      return tn("assignment.problemTooMany", problem.max);
    case "too-big":
      return t("assignment.problemTooBig", { name: problem.name, size: fileSize(problem.max) });
    case "type":
      return t("assignment.problemType", {
        name: problem.name,
        types: typeList(assignment.files?.types ?? []),
      });
    case "missing":
      return t("assignment.problemMissing", { name: problem.name });
    case "same-name":
      return t("assignment.problemSameName", { name: problem.name });
    case "no-name":
      return t("assignment.problemNoName", { name: problem.name });
    case "words":
      return t("assignment.problemWords", { count: problem.count, limit: problem.limit });
  }
}
