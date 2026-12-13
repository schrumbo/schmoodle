import { beforeAll, describe, expect, it } from "vitest";
import { courseItems, downloadRoot } from "../../src/core/files/course";
import { Library } from "../../src/core/files/library";
import type { MoodleClient } from "../../src/core/moodle/client";
import { fetchContents, type Section } from "../../src/core/moodle/contents";
import { fetchCourses, type Course } from "../../src/core/moodle/courses";
import { disk } from "../files/vault";
import { file } from "../stubs/storage";
import { signIn } from "./moodle";

interface Node {
  readonly process: {
    getBuiltinModule(id: string): { execFileSync(file: string, args: string[]): unknown };
  };
}

function seed(): void {
  const { process } = globalThis as unknown as Node;
  process
    .getBuiltinModule("node:child_process")
    .execFileSync("sh", ["dev/moodle/moodle.sh", "seed", "dev/moodle/seed.d/files.php"]);
}

let client: MoodleClient;
let course: Course;
let sections: Section[];

beforeAll(async () => {
  seed();
  const signed = await signIn("student1");
  client = signed.client;
  const found = (await fetchCourses(client, signed.userId)).find((c) => c.shortName === "ALG1");
  if (!found) throw new Error("ALG1 is missing");
  course = found;
  sections = await fetchContents(client, course.id);
});

const activity = (name: string) => {
  const found = sections.flatMap((section) => section.activities).find((a) => a.name === name);
  if (!found) throw new Error(`no activity ${name}`);
  return found;
};

describe("core_course_get_contents on the local Moodle", () => {
  it("reads sections and names without HTML escapes", () => {
    expect(sections[0]?.id).toBeGreaterThan(0);
    expect(sections[0]?.name).toBeTruthy();
    expect(activity("Ablauf & Termine").kind).toBe("page");
  });

  it("reads folder files with their real names and subfolders", () => {
    const folder = activity("Material [#1]: Übungen & Lösungen");
    expect(folder).toMatchObject({ kind: "folder", available: true });
    expect(folder.files.map((f) => [...f.folders, f.name].join("/")).sort()).toEqual([
      "Woche 1/Aufgabe #1 [alt].txt",
      "Woche 1/Größen.csv",
      "Woche 1/Lösungen/Lösung.md",
      "Übersicht [#].md",
    ]);
  });

  it("reads resources, links and the other activities", () => {
    expect(activity("Skript: Sortieren").files).toMatchObject([
      { name: "Skript Sortieren.md", folders: [], external: false },
    ]);
    expect(activity("Sortieren visualisiert")).toMatchObject({
      kind: "url",
      target: "https://visualgo.net/en/sorting",
      files: [],
    });
    expect(activity("Ablauf & Termine").files).toEqual([]);
    expect(activity("Ablauf & Termine").link).toContain("/mod/page/view.php");
  });

  it("downloads every listed file at its listed size into the vault", async () => {
    const device = disk();
    const library = new Library(device.vault, file());
    const mine = ["Skript: Sortieren", "Material [#1]: Übungen & Lösungen"].map(
      (n) => activity(n).id,
    );
    const items = courseItems(downloadRoot("Schmoodle"), course, sections).filter((item) =>
      mine.some((id) => item.key.startsWith(`c${course.id}/m${id}/`)),
    );
    expect(items).toHaveLength(5);
    for (const item of items) {
      const data = await client.download(item.url);
      expect(data.byteLength, item.name).toBe(item.size);
      await library.store("me", item, data);
      await expect(library.status("me", item)).resolves.toMatchObject({ state: "current" });
    }
    expect(device.paths().every((path) => !/[[\]#^|:]/.test(path))).toBe(true);
    expect(device.paths().some((path) => path.endsWith("/Woche 1/Lösungen/Lösung.md"))).toBe(true);
  });
});
