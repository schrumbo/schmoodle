import type { MoodleClient } from "./client";
import { MoodleError } from "./errors";
import { flag, list, number, record, text } from "./parse";

/** A file of a resource or folder activity. */
export interface ContentFile {
  readonly name: string;
  /** Folders inside the activity that lead to the file. */
  readonly folders: readonly string[];
  readonly size: number;
  readonly modified: number;
  readonly url: string;
  readonly type: string;
  /** Kept outside Moodle, so the listed size is not reliable. */
  readonly external: boolean;
}

/** One activity or resource on a course page. */
export interface Activity {
  readonly id: number;
  readonly instance: number;
  /** Moodle's module name, e.g. `assign` or `folder`. */
  readonly kind: string;
  readonly name: string;
  /** The activity's page in Moodle; empty for labels. */
  readonly link: string;
  /** Where a link activity points. */
  readonly target: string;
  readonly available: boolean;
  /** Why it is not available, in Moodle's words. */
  readonly note: string;
  readonly files: readonly ContentFile[];
}

/** A section of a course page. */
export interface Section {
  readonly id: number;
  readonly name: string;
  readonly activities: readonly Activity[];
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** A name as Moodle shows it, without the markup and HTML escapes its web services add. */
export function plain(value: string): string {
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
      if (body[0] !== "#") return ENTITIES[body.toLowerCase()] ?? whole;
      const hex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .trim();
}

function fromAddress(url: string): string[] | null {
  try {
    const match = /\/content\/\d+\/(.+)$/.exec(new URL(url).pathname);
    return match?.[1]?.split("/").map(decodeURIComponent) ?? null;
  } catch {
    return null;
  }
}

function contentFile(value: unknown): ContentFile[] {
  const file = record(value);
  const url = text(file["fileurl"]);
  if (text(file["type"]) !== "file" || !url) return [];
  const listed = [...text(file["filepath"]).split("/"), text(file["filename"])].filter(Boolean);
  const parts = fromAddress(url) ?? listed;
  const name = parts.at(-1);
  if (!name) return [];
  return [
    {
      name,
      folders: parts.slice(0, -1).filter(Boolean),
      size: number(file["filesize"]),
      modified: number(file["timemodified"]),
      url,
      type: text(file["mimetype"]),
      external: flag(file["isexternalfile"]),
    },
  ];
}

function activity(value: unknown): Activity[] {
  const module = record(value);
  const id = number(module["id"]);
  if (!id) return [];
  const kind = text(module["modname"]);
  const contents = list(module["contents"]);
  return [
    {
      id,
      instance: number(module["instance"]),
      kind,
      name: plain(text(module["name"])),
      link: text(module["url"]),
      target: kind === "url" ? text(record(contents[0])["fileurl"]) : "",
      available: module["uservisible"] === undefined || flag(module["uservisible"]),
      note: plain(text(module["availabilityinfo"])),
      files: kind === "resource" || kind === "folder" ? contents.flatMap(contentFile) : [],
    },
  ];
}

/** What is on the course page of `courseId`, as far as the user may see it. */
export async function fetchContents(client: MoodleClient, courseId: number): Promise<Section[]> {
  const value = await client.call("core_course_get_contents", { courseid: courseId });
  if (!Array.isArray(value)) throw new MoodleError("not-moodle");
  return value.map((entry) => {
    const section = record(entry);
    return {
      id: number(section["id"]),
      name: plain(text(section["name"])),
      activities: list(section["modules"]).flatMap(activity),
    };
  });
}
