import { describe, expect, it } from "vitest";
import { countWords, moodleName, typeAllowed, typeList } from "../../src/core/assignments/checks";
import {
  NO_CHANGES,
  planSubmission,
  problemsOf,
  type Draft,
} from "../../src/core/assignments/plan";
import type { Submission } from "../../src/core/moodle/assignments";
import { assignment } from "./fake";

const current: Submission = {
  id: 1,
  userId: 4,
  groupId: 0,
  attempt: 0,
  created: 1,
  modified: 1,
  state: "submitted",
  files: [{ name: "a.pdf", path: "/", size: 3, url: "u", modified: 1 }],
  text: { value: "<p>one two</p>", format: 1 },
  textFiles: [],
};

const adding = (...names: string[]): Draft => ({
  ...NO_CHANGES,
  added: names.map((name) => ({ path: `dir/${name}`, name })),
});

const size = () => 10;
const kinds = (draft: Draft, change = {}, submission: Submission | null = current) => {
  const sheet = assignment(change);
  return problemsOf(sheet, planSubmission(sheet, submission, draft, size)).map((p) => p.kind);
};

describe("plan", () => {
  it("shows what Moodle will hold: kept, new and replaced files", () => {
    const plan = planSubmission(assignment(), current, adding("b.pdf"), size);
    expect(plan.kept.map((file) => file.name)).toEqual(["a.pdf"]);
    expect(plan.added).toMatchObject([{ moodleName: "b.pdf", replaces: false, size: 10 }]);
    const same = planSubmission(assignment(), current, adding("a.pdf"), size);
    expect(same.kept).toEqual([]);
    expect(same.removed.map((file) => file.name)).toEqual(["a.pdf"]);
    expect(same.added[0]?.replaces).toBe(true);
  });

  it("enforces count, size, type and names", () => {
    const rules = { files: { maxFiles: 1, maxBytes: 5, types: [".pdf"] } };
    expect(kinds(adding("b.md"), rules)).toEqual(["too-big", "type", "too-many"]);
    expect(kinds(adding("a:b.pdf", "ab.pdf"))).toEqual(["same-name"]);
    expect(kinds(adding(':"'))).toEqual(["no-name"]);
  });

  it("enforces the word limit on new text only", () => {
    const limit = { onlineText: { wordLimit: 1 } };
    expect(
      kinds({ ...NO_CHANGES, text: { mode: "write", markdown: "a b", source: "" } }, limit),
    ).toEqual(["words"]);
    expect(kinds(adding("b.pdf"), limit)).toEqual([]);
  });

  it("refuses to send nothing or an empty submission", () => {
    expect(kinds(NO_CHANGES)).toEqual(["unchanged"]);
    expect(kinds({ added: [], removed: ["/a.pdf"], text: { mode: "remove" } })).toEqual(["empty"]);
    expect(
      kinds({ ...NO_CHANGES, text: { mode: "write", markdown: " ", source: "" } }, {}, null),
    ).toEqual(["unchanged"]);
  });

  it("ignores changes to a part the assignment does not take", () => {
    const sheet = assignment({ files: null, onlineText: null });
    const plan = planSubmission(sheet, current, adding("b.pdf"), size);
    expect(plan).toMatchObject({ filesChanged: false, textChanged: false, added: [] });
  });
});

describe("checks", () => {
  it("cleans names the way Moodle does", () => {
    expect(moodleName('Anna\'s "Blatt" & <Co>|1:2\\3.md')).toBe("Annas Blatt  Co123.md");
  });

  it("knows Moodle's type groups and does not judge what it cannot", () => {
    expect(typeAllowed("x.DOCX", ["document"])).toBe(true);
    expect(typeAllowed("x.md", ["document", ".zip"])).toBe(false);
    expect(typeAllowed("x.md", ["text/markdown"])).toBe(true);
    expect(typeAllowed("x.md", [])).toBe(true);
    expect(typeList(["web_image"])).toContain(".png");
  });

  it("counts words", () => {
    expect(countWords("Ein <b>kurzer</b> Satz – mit 5 Wörtern!")).toBe(6);
  });
});
