import { beforeEach, describe, expect, it } from "vitest";
import { isPending, Library, type Item } from "../../src/core/files/library";
import { bytes, file } from "../stubs/storage";
import { disk } from "./vault";

const OWNER = "https://moodle.test#7";
const DIR = "Schmoodle/Algorithms/Week 1";
const PATH = `${DIR}/Slides.pdf`;
const V1 = 1_796_000_000;
const V2 = V1 + 86_400;
const DATE = new Date(V2 * 1000);
const STAMP = `${DATE.getFullYear()}-${String(DATE.getMonth() + 1).padStart(2, "0")}-${String(DATE.getDate()).padStart(2, "0")}`;
const COPY = `${DIR}/Slides ${STAMP}.pdf`;

const item = (change: Partial<Item> = {}): Item => ({
  key: "c1/m2/Slides.pdf",
  root: "Schmoodle",
  folders: [
    { id: "c1", name: "Algorithms", hint: "ALG" },
    { id: "s3", name: "Week 1" },
  ],
  name: "Slides.pdf",
  size: 3,
  modified: V1,
  ...change,
});
const v2 = item({ modified: V2 });

let device: ReturnType<typeof disk>;
let manifest: ReturnType<typeof file>;
let library: Library;

beforeEach(() => {
  device = disk();
  manifest = file();
  library = new Library(device.vault, manifest);
});

const store = (data: string, what = item()) => library.store(OWNER, what, bytes(data));
const state = (what = item()) => library.status(OWNER, what);
const rename = async (from: string, to: string) => {
  device.move(from, to);
  await library.moved(from, to);
};

describe("a first download", () => {
  it("creates the file under course and section", async () => {
    await expect(state()).resolves.toMatchObject({ state: "new" });
    await expect(store("one")).resolves.toEqual({ path: PATH, written: "created" });
    await expect(state()).resolves.toEqual({ state: "current", path: PATH, edited: false });
  });

  it("records path, remote time, size and hash", async () => {
    await store("one");
    const saved = (await library.account(OWNER)).files[item().key];
    expect(saved).toMatchObject({ path: PATH, modified: V1, size: 3, adopted: false });
    expect(saved?.hash).toMatch(
      /^7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed$/,
    );
  });

  it("never replaces a file that is not ours", async () => {
    device.write(PATH, "mine");
    await expect(store("one")).resolves.toMatchObject({ path: `${DIR}/Slides (2).pdf` });
    expect(device.content(PATH)).toBe("mine");
  });

  it("does not overwrite a file that differs only in case", async () => {
    device.write(`${DIR}/slides.PDF`, "mine");
    await expect(store("one")).resolves.toMatchObject({ path: `${DIR}/Slides (2).pdf` });
    expect(device.content(`${DIR}/slides.PDF`)).toBe("mine");
  });

  it("takes an identical file instead of writing a second one, and never replaces it", async () => {
    device.write(PATH, "one");
    await expect(store("one")).resolves.toEqual({ path: PATH, written: "kept" });
    await expect(store("two", v2)).resolves.toEqual({ path: COPY, written: "copied" });
    expect(device.content(PATH)).toBe("one");
  });

  it("gives two Moodle files with one name two vault files", async () => {
    await store("one");
    const other = item({ key: "c1/m9/slides.pdf", name: "slides.pdf" });
    await expect(store("one", other)).resolves.toMatchObject({ path: `${DIR}/slides (2).pdf` });
  });

  it("does not let a second file take the place of a deleted one", async () => {
    await store("one");
    device.delete(PATH);
    const other = item({ key: "c1/m9/Slides.pdf" });
    await expect(store("abc", other)).resolves.toMatchObject({ path: `${DIR}/Slides (2).pdf` });
    await expect(state()).resolves.toMatchObject({ state: "removed" });
  });

  it("stores several files at once without one replacing another", async () => {
    const others = [1, 2, 3, 4, 5].map((n) => item({ key: `c1/m${n}/Slides.pdf` }));
    await Promise.all(others.map((other, n) => store(`v${n}`, other)));
    expect(device.paths()).toHaveLength(5);
  });
});

describe("a new version in Moodle", () => {
  beforeEach(async () => {
    await store("one");
  });

  it("is noticed by time or size", async () => {
    await expect(state(v2)).resolves.toMatchObject({ state: "update", edited: false });
    await expect(state(item({ size: 4 }))).resolves.toMatchObject({ state: "update" });
    expect(isPending(await library.account(OWNER), v2)).toBe(true);
    expect(isPending(await library.account(OWNER), item())).toBe(false);
  });

  it("replaces an unchanged file in place, so links survive", async () => {
    await expect(store("two", v2)).resolves.toEqual({ path: PATH, written: "updated" });
    expect(device.content(PATH)).toBe("two");
    expect(device.paths()).toEqual([PATH]);
  });

  it("lands next to a file the user changed, which stays byte for byte", async () => {
    device.write(PATH, "one, annotated");
    await expect(state(v2)).resolves.toMatchObject({ state: "update", edited: true });
    await expect(store("two", v2)).resolves.toEqual({ path: COPY, written: "copied" });
    expect(device.content(PATH)).toBe("one, annotated");
    expect(device.content(COPY)).toBe("two");
    expect(device.calls.replaced).toEqual([]);
    await expect(state(v2)).resolves.toEqual({ state: "current", path: COPY, edited: false });
  });

  it("notices an edit that keeps the length", async () => {
    device.write(PATH, "ONE");
    await expect(state()).resolves.toMatchObject({ state: "changed" });
    await expect(store("two", v2)).resolves.toMatchObject({ written: "copied" });
    expect(device.content(PATH)).toBe("ONE");
  });

  it("updates the copy in place afterwards and never piles up dates", async () => {
    device.write(PATH, "edited");
    await store("two", v2);
    const v3 = item({ modified: V2 + 1 });
    await expect(store("tri", v3)).resolves.toEqual({ path: COPY, written: "updated" });
    device.write(COPY, "edited too");
    const v4 = item({ modified: V2 + 2 });
    await expect(store("qua", v4)).resolves.toMatchObject({
      path: `${DIR}/Slides ${STAMP} (2).pdf`,
    });
    expect(device.content(COPY)).toBe("edited too");
  });

  it("does not take over a file the user put under the dated name", async () => {
    device.write(PATH, "edited");
    device.write(COPY, "something else");
    await expect(store("two", v2)).resolves.toMatchObject({
      path: `${DIR}/Slides ${STAMP} (2).pdf`,
    });
    expect(device.content(COPY)).toBe("something else");
  });

  it("writes nothing when only the time in Moodle moved", async () => {
    await expect(store("one", v2)).resolves.toEqual({ path: PATH, written: "kept" });
    await expect(state(v2)).resolves.toMatchObject({ state: "current" });
    expect(device.calls.replaced).toEqual([]);
  });

  it("writes no copy when the content is still what the user started from", async () => {
    device.write(PATH, "ONE");
    await expect(store("one", v2)).resolves.toEqual({ path: PATH, written: "kept" });
    await expect(state(v2)).resolves.toMatchObject({ state: "changed" });
    await expect(store("one")).resolves.toEqual({ path: PATH, written: "kept" });
    expect(device.content(PATH)).toBe("ONE");
    expect(device.paths()).toEqual([PATH]);
  });

  it("still knows a changed file after the same version was stored again", async () => {
    device.write(PATH, "ONE");
    await store("one");
    await expect(store("two", v2)).resolves.toMatchObject({ written: "copied" });
    expect(device.content(PATH)).toBe("ONE");
  });

  it("is recognised when the user already has exactly that content", async () => {
    device.write(PATH, "two");
    await expect(store("two", v2)).resolves.toEqual({ path: PATH, written: "kept" });
  });
});

describe("a file the user deleted", () => {
  beforeEach(async () => {
    await store("one");
    device.delete(PATH);
  });

  it("is not pending until Moodle changes it", async () => {
    await expect(state()).resolves.toMatchObject({ state: "removed", path: "" });
    expect(isPending(await library.account(OWNER), item())).toBe(false);
    await expect(state(v2)).resolves.toMatchObject({ state: "update" });
  });

  it("comes back to its place when asked", async () => {
    await expect(store("one")).resolves.toEqual({ path: PATH, written: "created" });
  });

  it("never replaces what the user put there since", async () => {
    device.write(PATH, "mine");
    await expect(store("two", v2)).resolves.toMatchObject({ written: "copied" });
    expect(device.content(PATH)).toBe("mine");
  });
});

describe("renames and moves in the vault", () => {
  beforeEach(async () => {
    await store("one");
  });

  it("follows a renamed file", async () => {
    await rename(PATH, "Notes/Lecture.pdf");
    await expect(state()).resolves.toMatchObject({ state: "current", path: "Notes/Lecture.pdf" });
    await expect(store("two", v2)).resolves.toEqual({
      path: "Notes/Lecture.pdf",
      written: "updated",
    });
  });

  it("follows a case only rename", async () => {
    await rename(PATH, `${DIR}/slides.pdf`);
    await expect(store("two", v2)).resolves.toMatchObject({ written: "updated" });
  });

  it("puts new files into a course folder the user moved", async () => {
    await rename("Schmoodle/Algorithms", "Uni/Algo");
    await expect(state()).resolves.toMatchObject({ path: "Uni/Algo/Week 1/Slides.pdf" });
    const next = item({ key: "c1/m9/Sheet.pdf", name: "Sheet.pdf" });
    await expect(store("abc", next)).resolves.toMatchObject({ path: "Uni/Algo/Week 1/Sheet.pdf" });
    const week2 = item({
      key: "c1/m10/A.pdf",
      name: "A.pdf",
      folders: [
        { id: "c1", name: "Algorithms" },
        { id: "s4", name: "Week 2" },
      ],
    });
    await expect(store("abc", week2)).resolves.toMatchObject({ path: "Uni/Algo/Week 2/A.pdf" });
  });

  it("starts over in a new download folder from the settings", async () => {
    const next = item({ key: "c1/m9/Sheet.pdf", name: "Sheet.pdf", root: "Elsewhere" });
    await expect(store("abc", next)).resolves.toMatchObject({
      path: "Elsewhere/Algorithms/Week 1/Sheet.pdf",
    });
  });

  it("works when Obsidian reports the files of a moved folder one by one first", async () => {
    device.move("Schmoodle", "Uni");
    await library.moved(PATH, "Uni/Algorithms/Week 1/Slides.pdf");
    await library.moved("Schmoodle", "Uni");
    await expect(state()).resolves.toMatchObject({
      state: "current",
      path: "Uni/Algorithms/Week 1/Slides.pdf",
    });
  });

  it("forgets the place of a deleted file that another file was moved to", async () => {
    const other = item({ key: "c1/m9/Sheet.pdf", name: "Sheet.pdf" });
    await store("abc", other);
    device.delete(PATH);
    await rename(`${DIR}/Sheet.pdf`, PATH);
    await expect(state()).resolves.toMatchObject({ state: "removed" });
    await expect(state(other)).resolves.toMatchObject({ state: "current", path: PATH });
  });

  it("treats a move into a hidden folder as a removal", async () => {
    await rename(PATH, ".trash/Slides.pdf");
    await expect(state()).resolves.toMatchObject({ state: "removed" });
  });

  it("leaves the manifest alone for unrelated renames", async () => {
    const before = manifest.text;
    await library.moved("Notes/a.md", "Notes/b.md");
    expect(manifest.text).toBe(before);
  });
});

describe("folders with the same name", () => {
  const inCourse = (id: number, hint: string) =>
    item({
      key: `c${id}/m1/a.pdf`,
      name: "a.pdf",
      folders: [{ id: `c${id}`, name: "Analysis I", hint }],
    });

  it("are told apart by the short name", async () => {
    await expect(store("abc", inCourse(1, "ANA-25"))).resolves.toMatchObject({
      path: "Schmoodle/Analysis I/a.pdf",
    });
    await expect(store("abc", inCourse(2, "ANA-26"))).resolves.toMatchObject({
      path: "Schmoodle/Analysis I (ANA-26)/a.pdf",
    });
  });

  it("are numbered in the order they were reserved, whichever file arrives first", async () => {
    const first = item({ key: "a", folders: [{ id: "s1", name: "Topic" }] });
    const second = item({ key: "b", folders: [{ id: "s2", name: "topic" }] });
    await library.reserve(OWNER, [first, second]);
    await expect(store("abc", second)).resolves.toMatchObject({
      path: "Schmoodle/topic (2)/Slides.pdf",
    });
  });
});

describe("the manifest", () => {
  it("keeps accounts apart and survives a restart", async () => {
    await store("one");
    const later = new Library(device.vault, manifest);
    await expect(later.status(OWNER, item())).resolves.toMatchObject({ state: "current" });
    await expect(later.status("other#1", item())).resolves.toMatchObject({ state: "new" });
  });

  it("is set aside when damaged, and files stay untouched", async () => {
    await store("one");
    manifest.text = "{broken";
    const later = new Library(device.vault, manifest);
    await expect(later.store(OWNER, v2, bytes("two"))).resolves.toMatchObject({
      path: `${DIR}/Slides (2).pdf`,
    });
    expect(manifest.preserved).toEqual(["{broken"]);
    expect(device.content(PATH)).toBe("one");
  });

  it("does not read unchanged files to tell their state", async () => {
    await store("one");
    device.calls.read = 0;
    await state();
    expect(device.calls.read).toBe(0);
  });

  it("works without file times", async () => {
    delete device.vault.stat;
    await store("one");
    device.write(PATH, "ONE");
    await expect(state()).resolves.toMatchObject({ state: "changed" });
  });

  it("remembers which courses to keep in the vault", async () => {
    await library.keep(OWNER, 4, true);
    await library.keep(OWNER, 4, true);
    expect((await library.account(OWNER)).keep).toEqual([4]);
    await library.keep(OWNER, 4, false);
    expect((await library.account(OWNER)).keep).toEqual([]);
  });
});
