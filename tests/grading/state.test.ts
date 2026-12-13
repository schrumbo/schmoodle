import { describe, expect, it, vi } from "vitest";
import type * as Grading from "../../src/core/moodle/grading";
import { saveGrade, type Standing } from "../../src/core/moodle/grading";
import { draftKey } from "../../src/core/grading/drafts";
import { GradingState, type AssignmentData } from "../../src/ui/grading/state.svelte";
import type { App } from "../../src/ui/state/app.svelte";
import { assignment } from "../assignments/fake";
import { host } from "../stubs/host";

const moodle = vi.hoisted(() => ({ standings: new Map<number, unknown>() }));

vi.mock("../../src/core/moodle/grading", async (original) => ({
  ...(await original<typeof Grading>()),
  fetchStanding: vi.fn((_client, _assignment, userId: number) =>
    Promise.resolve(moodle.standings.get(userId)),
  ),
  saveGrade: vi.fn(),
}));

const person = (id: number, groupId: number) => ({
  id,
  name: `P${id}`,
  submitted: true,
  needsGrading: true,
  groupId,
  groupName: groupId ? "Blue" : "",
  blindId: 0,
});

const data: AssignmentData = {
  assignment: assignment({ teamSubmission: true }),
  comments: true,
  method: "simple",
  scale: [],
  participants: [person(1, 5), person(2, 5), person(3, 0), person(4, 0)],
  grades: [],
};

const none: Standing = {
  grade: null,
  modified: 0,
  comment: "",
  attempt: 0,
  submissionModified: 0,
};

async function open(files = host()) {
  const resource = {
    value: data,
    error: "",
    refresh: () => Promise.resolve(),
    change: () => Promise.resolve(),
  };
  const app = {
    host: files,
    settings: { folder: "Schmoodle" },
    required: () => ({ owner: "a", client: {} }),
    resource: () => resource,
    report: (error: unknown) => {
      throw error;
    },
  } as unknown as App;
  const grading = new GradingState(app);
  await vi.waitFor(() => expect(grading.ready).toBe(true));
  return { grading, files };
}

describe("grading drafts", () => {
  it("shares one draft per team and follows the team switch", async () => {
    const { grading } = await open();
    const standings = { 1: none, 2: none };
    grading.edit(data, 2, standings, { grade: "7" });
    expect(grading.draftOf(data, 1)?.grade).toBe("7");
    expect(Object.keys(grading.draftOf(data, 1)?.bases ?? {})).toEqual(["1", "2"]);
    grading.edit(data, 2, standings, { team: false });
    expect(grading.draftOf(data, 1)).toBeUndefined();
    expect(grading.draftOf(data, 2)).toMatchObject({ grade: "7", team: false, userId: 2 });
    expect(grading.draftsIn(data.assignment.id)).toHaveLength(1);
  });

  it("never treats people without a group as a team", async () => {
    const { grading } = await open();
    grading.edit(data, 3, { 3: none }, { grade: "1" });
    expect(grading.draftOf(data, 3)).toMatchObject({ team: false });
    expect(grading.draftOf(data, 4)).toBeUndefined();
  });

  it("keeps drafts across a new state, as after signing out", async () => {
    const first = await open();
    first.grading.edit(data, 3, { 3: none }, { comment: "typed" });
    await vi.waitFor(() => expect(first.files.files.get("grading.json")?.text).toContain("typed"));
    const second = await open(first.files);
    expect(second.grading.draftOf(data, 3)?.comment).toBe("typed");
  });

  it("keeps a member's own draft when the team gets a grade", async () => {
    const { grading } = await open();
    const standings = { 1: none, 2: none };
    grading.edit(data, 1, standings, { team: false, comment: "only for P1" });
    grading.edit(data, 2, standings, { grade: "7" });
    expect(grading.draftOf(data, 1)).toMatchObject({ comment: "only for P1", team: false });
    expect(grading.draftOf(data, 2)).toMatchObject({ grade: "7", team: false });
    grading.edit(data, 2, standings, { team: true });
    expect(grading.draftOf(data, 1)).toMatchObject({ comment: "only for P1", team: false });
    expect(grading.draftOf(data, 2)).toMatchObject({ grade: "7", team: true });
    grading.edit(data, 1, standings, { team: true });
    expect(grading.draftOf(data, 2)).toMatchObject({ grade: "7", comment: "only for P1" });
    expect(grading.draftsIn(data.assignment.id)).toHaveLength(1);
  });

  it("keeps what is typed while publishing, on top of the published grade", async () => {
    const { grading } = await open();
    moodle.standings.set(3, none);
    grading.edit(data, 3, { 3: none }, { grade: "5" });
    vi.mocked(saveGrade).mockImplementationOnce(() => {
      grading.edit(data, 3, { 3: none }, { comment: "typed meanwhile" });
      moodle.standings.set(3, { ...none, grade: 5, modified: 9 });
      return Promise.resolve();
    });
    await grading.publish([draftKey(data.assignment.id, 3)]);
    expect(grading.draftOf(data, 3)).toMatchObject({
      comment: "typed meanwhile",
      bases: { 3: { grade: 5, modified: 9 } },
    });
  });

  it("gives assignments of one name their own folders for copies", async () => {
    const { grading } = await open();
    const first = grading.folder(assignment({ id: 1, name: "Sheet" }));
    const second = grading.folder(assignment({ id: 2, name: "Sheet" }));
    expect(first).not.toBe(second);
    expect(first).toContain("Sheet (1)");
  });

  it("publishes team drafts and own drafts together", async () => {
    const { grading, files } = await open();
    for (const id of [1, 2, 3]) moodle.standings.set(id, none);
    grading.edit(data, 2, { 1: none, 2: none }, { grade: "7" });
    grading.edit(data, 3, { 3: none }, { grade: "5" });
    await grading.publishAll(data.assignment.id);
    expect(files.asked[0]?.lines.filter((line) => /^P\d/.test(line))).toHaveLength(2);
  });
});
