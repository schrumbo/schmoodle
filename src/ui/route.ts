import { number, record } from "../core/moodle/parse";

/** Where inside the plugin a view is. */
export type Route =
  | { readonly page: "today" }
  | { readonly page: "courses" }
  | { readonly page: "course"; readonly courseId: number }
  | { readonly page: "assignment"; readonly courseId: number; readonly assignmentId: number }
  | { readonly page: "grading" }
  | {
      readonly page: "submissions";
      readonly courseId: number;
      readonly assignmentId: number;
      readonly userId?: number;
    }
  | { readonly page: "news" }
  | { readonly page: "compose"; readonly courseId?: number };

export const HOME: Route = { page: "today" };

/** A route from a saved view state; anything odd leads home. */
export function parseRoute(state: unknown): Route {
  const value = record(state);
  const courseId = number(value["courseId"]);
  const assignmentId = number(value["assignmentId"]);
  const userId = number(value["userId"]);
  switch (value["page"]) {
    case "courses":
      return { page: "courses" };
    case "course":
      return courseId ? { page: "course", courseId } : { page: "courses" };
    case "assignment":
      return courseId && assignmentId ? { page: "assignment", courseId, assignmentId } : HOME;
    case "grading":
      return { page: "grading" };
    case "submissions":
      if (!courseId || !assignmentId) return { page: "grading" };
      return { page: "submissions", courseId, assignmentId, ...(userId ? { userId } : {}) };
    case "news":
      return { page: "news" };
    case "compose":
      return { page: "compose", ...(courseId ? { courseId } : {}) };
    default:
      return HOME;
  }
}

/** One step up from `route`, or null at a top page. */
export function parentOf(route: Route): Route | null {
  switch (route.page) {
    case "course":
      return { page: "courses" };
    case "assignment":
      return { page: "course", courseId: route.courseId };
    case "submissions":
      return route.userId
        ? { page: "submissions", courseId: route.courseId, assignmentId: route.assignmentId }
        : { page: "grading" };
    case "compose":
      return { page: "news" };
    case "today":
    case "courses":
    case "grading":
    case "news":
      return null;
  }
}

/** The tab a page belongs to. */
export function tabOf(route: Route): "today" | "courses" | "grading" | "news" {
  switch (route.page) {
    case "today":
      return "today";
    case "courses":
    case "course":
    case "assignment":
      return "courses";
    case "grading":
    case "submissions":
      return "grading";
    case "news":
    case "compose":
      return "news";
  }
}
