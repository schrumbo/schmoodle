import { describe, expect, it } from "vitest";
import { DraftStore, NO_DRAFTS, parseDrafts, type Draft } from "../../src/core/grading/drafts";
import { formatGrade, parseGrade, sameGrade } from "../../src/core/grading/grade";
import { publishDraft, type Job, type PublishDeps } from "../../src/core/grading/publish";
import type { GradeWrite, Standing } from "../../src/core/moodle/grading";
import { JsonFile } from "../../src/core/storage/json-file";
import { file } from "../stubs/storage";

const none: Standing = {
  grade: null,
  modified: 0,
  comment: "",
  attempt: 0,
  submissionModified: 5,
};

function moodle(start: Record<number, Partial<Standing>> = {}) {
  const held = new Map<number, Standing>();
  for (const [id, value] of Object.entries(start)) held.set(Number(id), { ...none, ...value });
  const writes: GradeWrite[] = [];
  const fail = new Set<number>();
  const ignoreGrade = new Set<number>();
  const deps: PublishDeps = {
    read: (userId) => Promise.resolve(held.get(userId) ?? none),
    write: (write) => {
      if (fail.has(write.userId)) return Promise.reject(new Error("offline"));
      writes.push(write);
      const before = held.get(write.userId) ?? none;
      held.set(write.userId, {
        ...before,
        grade: ignoreGrade.has(write.userId) ? before.grade : write.grade,
        comment: write.comment ?? before.comment,
        modified: before.modified + 1,
      });
      return Promise.resolve();
    },
  };
  return { deps, writes, held, fail, ignoreGrade };
}

const job = (change: Partial<Job> = {}): Job => ({
  assignmentId: 7,
  userIds: [1],
  bases: { 1: none, 2: none },
  change: { grade: 12 },
  comments: true,
  workflow: false,
  method: "simple",
  verified: false,
  ...change,
});

describe("grades", () => {
  const points = { kind: "points", max: 20 } as const;
  const scale = { kind: "scale", scaleId: 3 } as const;

  it("reads commas, rejects what Moodle would drop", () => {
    expect(parseGrade("12,5", points)).toEqual({ ok: true, value: 12.5 });
    expect(parseGrade(" ", points)).toEqual({ ok: true, value: null });
    expect(parseGrade("21", points)).toEqual({ ok: false, problem: "out-of-range" });
    expect(parseGrade("-1", points)).toEqual({ ok: false, problem: "not-a-number" });
    expect(parseGrade("1e1", points)).toEqual({ ok: false, problem: "not-a-number" });
    expect(parseGrade("4", scale, 3)).toEqual({ ok: false, problem: "out-of-range" });
    expect(parseGrade("3", scale, 3)).toEqual({ ok: true, value: 3 });
  });

  it("words stored grades", () => {
    expect(formatGrade(12.5, points, [], "de")).toBe("12,5 / 20");
    expect(formatGrade(2, scale, ["no", "yes"], "en")).toBe("yes");
    expect(formatGrade(null, points, [], "en")).toBe("");
    expect(sameGrade(12, 12.000001)).toBe(true);
    expect(sameGrade(null, 0)).toBe(false);
  });
});

describe("publishing", () => {
  it("writes grade and comment and reads them back", async () => {
    const site = moodle();
    const outcome = await publishDraft(
      site.deps,
      job({ change: { grade: 12, comment: "<p>ok</p>" } }),
    );
    expect(outcome.kind).toBe("published");
    expect(site.writes).toEqual([
      { assignmentId: 7, userId: 1, grade: 12, attempt: 0, comment: "<p>ok</p>" },
    ]);
  });

  it("keeps the other half", async () => {
    const before = { grade: 9, comment: "<p>old</p>", modified: 3 };
    const site = moodle({ 1: before });
    const base = { ...none, ...before };
    await publishDraft(site.deps, job({ change: { grade: 10 }, bases: { 1: base } }));
    expect(site.writes[0]?.comment).toBe("<p>old</p>");
    await publishDraft(
      site.deps,
      job({ change: { comment: "new" }, bases: { 1: site.held.get(1) ?? none } }),
    );
    expect(site.writes[1]?.grade).toBe(10);
  });

  it("writes nothing when Moodle changed meanwhile", async () => {
    for (const later of [
      { grade: 3 },
      { modified: 9 },
      { comment: "x" },
      { submissionModified: 6 },
    ]) {
      const site = moodle({ 1: later });
      const outcome = await publishDraft(site.deps, job());
      expect(outcome.kind).toBe("conflict");
      expect(site.writes).toEqual([]);
    }
  });

  it("writes to nobody when one team member changed", async () => {
    const site = moodle({ 2: { modified: 4, grade: 1 } });
    const outcome = await publishDraft(site.deps, job({ userIds: [1, 2] }));
    expect(outcome.kind).toBe("conflict");
    expect(site.writes).toEqual([]);
  });

  it("can be retried after a partial failure", async () => {
    const site = moodle();
    site.fail.add(2);
    const first = await publishDraft(site.deps, job({ userIds: [1, 2] }));
    expect(first).toMatchObject({ kind: "failed", reason: "error", done: [1], userId: 2 });
    site.fail.clear();
    const second = await publishDraft(site.deps, job({ userIds: [1, 2] }));
    expect(second.kind).toBe("published");
    expect(site.writes.map((write) => write.userId)).toEqual([1, 2]);
  });

  it("never claims success for a grade Moodle did not keep", async () => {
    const site = moodle();
    site.ignoreGrade.add(1);
    const outcome = await publishDraft(site.deps, job());
    expect(outcome).toMatchObject({ kind: "failed", reason: "not-taken" });
  });

  it("refuses whatever would delete a rubric grade", async () => {
    const graded = { grade: 80, modified: 1 };
    const bases = { 1: { ...none, ...graded } };
    for (const [method, reason] of [
      ["advanced", "advanced-graded"],
      ["unknown", "unverified"],
    ] as const) {
      const site = moodle({ 1: graded });
      const outcome = await publishDraft(
        site.deps,
        job({ method, bases, change: { comment: "x" } }),
      );
      expect(outcome).toEqual({ kind: "refused", reason });
      expect(site.writes).toEqual([]);
    }
    const site = moodle();
    expect(await publishDraft(site.deps, job({ method: "advanced" }))).toEqual({
      kind: "refused",
      reason: "advanced-grade",
    });
    expect(await publishDraft(site.deps, job({ workflow: true }))).toEqual({
      kind: "refused",
      reason: "workflow",
    });
    const commented = await publishDraft(
      site.deps,
      job({ method: "advanced", change: { comment: "c" } }),
    );
    expect(commented.kind).toBe("published");
    expect(site.writes[0]?.grade).toBeNull();
  });
});

describe("drafts", () => {
  const draft: Draft = {
    courseId: 2,
    assignmentId: 7,
    userId: 1,
    grade: "12",
    comment: null,
    team: false,
    bases: { 1: none },
    savedAt: 1,
  };

  it("survive a new instance and stay per account", async () => {
    const disk = file();
    const open = (owner: string) =>
      new DraftStore(new JsonFile(disk, () => NO_DRAFTS, parseDrafts), owner);
    await open("a").put(draft);
    await open("b").put({ ...draft, grade: "1" });
    expect((await open("a").load()).drafts["7:1"]).toEqual(draft);
    await open("a").put({ ...draft, grade: null });
    expect((await open("a").load()).drafts).toEqual({});
    expect((await open("b").load()).drafts["7:1"]?.grade).toBe("1");
  });

  it("sets a damaged file aside instead of overwriting it", async () => {
    const disk = file();
    disk.text = "{oops";
    const store = new DraftStore(new JsonFile(disk, () => NO_DRAFTS, parseDrafts), "a");
    await store.put(draft);
    expect(disk.preserved).toEqual(["{oops"]);
  });
});
