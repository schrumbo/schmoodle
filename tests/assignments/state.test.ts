import { describe, expect, it } from "vitest";
import { Drafts } from "../../src/core/assignments/drafts";
import { buckets, type TodoItem } from "../../src/core/assignments/overview";
import { NO_CHANGES } from "../../src/core/assignments/plan";
import { situation } from "../../src/core/assignments/situation";
import { parseSubmissionStatus, plainText } from "../../src/core/moodle/assignments";
import { file } from "../stubs/storage";
import { assignment, FakeMoodle } from "./fake";

describe("drafts", () => {
  const draft = {
    added: [{ path: "Notes/a.md", name: "a.md" }],
    removed: ["/x"],
    text: { mode: "write" as const, markdown: "typed", source: "Notes/a.md" },
  };

  it("survive a restart, per account, and follow renames", async () => {
    const storage = file();
    await new Drafts(storage).save("me", 7, draft);
    await new Drafts(storage).rename("Notes", "Uni");
    await expect(new Drafts(storage).load("me")).resolves.toEqual({
      7: {
        ...draft,
        added: [{ path: "Uni/a.md", name: "a.md" }],
        text: { ...draft.text, source: "Uni/a.md" },
      },
    });
    await expect(new Drafts(storage).load("other")).resolves.toEqual({});
  });

  it("are dropped once nothing is changed, and a damaged file is set aside", async () => {
    const storage = file();
    const drafts = new Drafts(storage);
    await drafts.save("me", 7, draft);
    await drafts.save("me", 7, NO_CHANGES);
    await expect(drafts.load("me")).resolves.toEqual({});
    storage.text = "not json";
    await expect(new Drafts(storage).load("me")).resolves.toEqual({});
    expect(storage.preserved).toEqual(["not json"]);
  });
});

describe("situation", () => {
  const moodle = new FakeMoodle();
  const open = () => parseSubmissionStatus(moodle.status());
  const closed = () => {
    moodle.canEdit = false;
    const status = parseSubmissionStatus(moodle.status());
    moodle.canEdit = true;
    return status;
  };

  it("says why nothing can be changed", () => {
    expect(situation(assignment({ allowFrom: 20 }), closed(), 4, 10).blocked).toBe("not-open");
    expect(situation(assignment({ cutoffDate: 5 }), closed(), 4, 10).blocked).toBe("closed");
    expect(situation(assignment({ files: null, onlineText: null }), open(), 4, 10).blocked).toBe(
      "no-online",
    );
    expect(situation(assignment({ timeLimit: 60 }), open(), 4, 10)).toMatchObject({
      canEdit: false,
      blocked: "timed",
    });
    expect(
      situation(assignment({ teamSubmission: true, preventNotInGroup: true }), closed(), 4, 10)
        .blocked,
    ).toBe("no-group");
  });

  it("marks late work", () => {
    moodle.state = "submitted";
    expect(situation(assignment({ dueDate: 50 }), open(), 4, 200)).toMatchObject({
      done: true,
      late: true,
      submittedAt: 100,
    });
    moodle.state = "new";
  });
});

describe("start page", () => {
  const now = 1_000_000_000;
  const day = 86_400;
  const item = (name: string, change: Partial<TodoItem>): TodoItem => ({
    id: name.length,
    courseId: 1,
    courseName: "C",
    name,
    due: 0,
    allowFrom: 0,
    done: false,
    draft: false,
    late: false,
    canEdit: true,
    canSubmit: false,
    blocked: null,
    gradedAt: 0,
    gradeText: "",
    hasComments: false,
    ...change,
  });
  const names = (items: readonly TodoItem[]) => items.map((entry) => entry.name);

  it("sorts by urgency and offers one next step", () => {
    const lists = buckets(
      [
        item("later", { due: now + 20 * day }),
        item("soon", { due: now + 2 * day }),
        item("overdue", { due: now - day }),
        item("missed", { due: now - day, canEdit: false, blocked: "closed" }),
        item("done", { due: now - day, done: true }),
        item("graded", { done: true, gradedAt: now - day }),
        item("offline", { due: now + day, canEdit: false, blocked: "no-online" }),
        item("anytime", {}),
      ],
      now,
    );
    expect(lists.next?.name).toBe("overdue");
    expect(names(lists.overdue)).toEqual(["overdue"]);
    expect(names(lists.soon)).toEqual(["soon"]);
    expect(names(lists.later)).toEqual(["later", "anytime"]);
    expect(names(lists.closed)).toEqual(["missed"]);
    expect(names(lists.graded)).toEqual(["graded"]);
    expect(lists.handedIn).toBe(2);
  });

  it("is calm with nothing to do", () => {
    expect(buckets([], now).next).toBeNull();
  });
});

describe("Moodle text", () => {
  it("becomes plain", () => {
    expect(plainText("85.00&nbsp;/&nbsp;100.00")).toBe("85.00 / 100.00");
    expect(plainText("<b>A</b> &amp; &#228; &#xe4; &bogus;")).toBe("A & ä ä &bogus;");
  });
});
