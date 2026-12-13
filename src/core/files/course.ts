import type { Activity, ContentFile, Section } from "../moodle/contents";
import type { Folder, Item } from "./library";
import { safePath } from "./names";

/** A file of a course with everything needed to fetch and place it. */
export interface CourseItem extends Item {
  readonly url: string;
  readonly type: string;
  readonly external: boolean;
}

export interface CourseName {
  readonly id: number;
  readonly name: string;
  readonly shortName: string;
}

/** The download folder of the settings as a safe path. */
export function downloadRoot(folder: string): string {
  return safePath(folder) || "Schmoodle";
}

/** Folder activities and resources with several files get a folder of their own. */
export function ownFolder(activity: Activity): boolean {
  return activity.kind === "folder" || activity.files.length > 1;
}

function item(
  root: string,
  courseId: number,
  folders: readonly Folder[],
  activity: Activity,
  file: ContentFile,
): CourseItem {
  const inner: Folder[] = [];
  if (ownFolder(activity)) inner.push({ id: `m${activity.id}`, name: activity.name });
  file.folders.forEach((name, depth) => {
    inner.push({ id: `m${activity.id}/${file.folders.slice(0, depth + 1).join("/")}`, name });
  });
  return {
    key: `c${courseId}/m${activity.id}/${[...file.folders, file.name].join("/")}`,
    root,
    folders: [...folders, ...inner],
    name: file.name,
    size: file.size,
    modified: file.modified,
    url: file.url,
    type: file.type,
    external: file.external,
  };
}

/** Every file of the course, laid out as `<root>/<course>/<section>/…`. */
export function courseItems(
  root: string,
  course: CourseName,
  sections: readonly Section[],
): CourseItem[] {
  return sections.flatMap((section) => {
    const folders: Folder[] = [
      { id: `c${course.id}`, name: course.name, hint: course.shortName },
      { id: `s${section.id}`, name: section.name || course.shortName },
    ];
    return section.activities
      .filter((activity) => activity.available)
      .flatMap((activity) =>
        activity.files.map((file) => item(root, course.id, folders, activity, file)),
      );
  });
}
