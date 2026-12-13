import { beforeAll, describe, expect, it } from "vitest";
import { publishDraft, type Job } from "../../src/core/grading/publish";
import { currentSubmission, fetchSubmissionStatus } from "../../src/core/moodle/assignments";
import { MoodleClient, requestToken } from "../../src/core/moodle/client";
import {
  fetchGradable,
  fetchGrades,
  fetchMethod,
  fetchParticipants,
  fetchScale,
  fetchStanding,
  saveGrade,
  type Gradable,
  type Standing,
} from "../../src/core/moodle/grading";
import { http, signIn, site } from "./moodle";

let grader: MoodleClient;
let tutor: MoodleClient;
let gradable: Gradable[] = [];

const as = async (username: string) =>
  new MoodleClient(http, site, await requestToken(http, site, username, "Test-1234!"));

const named = (name: string) => {
  const found = gradable.find((each) => each.assignment.name === name);
  if (!found) throw new Error(`seed dev/moodle/seed.d/grading.php first: ${name}`);
  return found.assignment;
};

async function person(assignment: string, name: string) {
  const all = await fetchParticipants(grader, named(assignment).id);
  const found = all.find((each) => each.name.startsWith(name));
  if (!found) throw new Error(`no participant ${name}`);
  return found;
}

async function publish(
  client: MoodleClient,
  name: string,
  userId: number,
  change: Job["change"],
  rest: Partial<Job> = {},
) {
  const assignment = named(name);
  return publishDraft(
    {
      read: (id) => fetchStanding(client, assignment, id),
      write: (write) => saveGrade(client, write),
    },
    {
      assignmentId: assignment.id,
      userIds: [userId],
      bases: { [userId]: await fetchStanding(client, assignment, userId) },
      change,
      comments: true,
      workflow: assignment.markingWorkflow,
      method: "simple",
      verified: false,
      ...rest,
    },
  );
}

beforeAll(async () => {
  grader = await as("grader");
  tutor = await as("tutor");
  gradable = await fetchGradable(grader);
});

describe("grading against Moodle", () => {
  it("knows who grades", async () => {
    expect(gradable.every((each) => each.comments)).toBe(true);
    const own = await fetchSubmissionStatus(grader, named("Essay").id);
    expect(own.gradingSummary).toMatchObject({ participants: 3, submitted: 2 });
    const student = await signIn("student1");
    const theirs = (await fetchGradable(student.client))[0];
    if (!theirs) throw new Error("seed first");
    const status = await fetchSubmissionStatus(student.client, theirs.assignment.id);
    expect(status.gradingSummary).toBeNull();
  });

  it("publishes points with a comment and reads both back", async () => {
    const anna = await person("Essay", "Anna");
    expect(anna).toMatchObject({ submitted: true, blindId: 0 });
    const before = await fetchStanding(grader, named("Essay"), anna.id);
    const points = before.grade === 17.5 ? 16.5 : 17.5;
    const outcome = await publish(grader, "Essay", anna.id, {
      grade: points,
      comment: "<p>Gut <strong>gemacht</strong></p>",
    });
    expect(outcome.kind).toBe("published");
    const grades = await fetchGrades(grader, named("Essay").id);
    expect(grades.find((each) => each.userId === anna.id)?.grade).toBe(points);
    const again = await publish(grader, "Essay", anna.id, { grade: 18 });
    expect(again).toMatchObject({
      standings: { [anna.id]: { grade: 18, comment: "<p>Gut <strong>gemacht</strong></p>" } },
    });
  });

  it("notices a change made in Moodle meanwhile", async () => {
    const ben = await person("Essay", "Ben");
    const base = await fetchStanding(grader, named("Essay"), ben.id);
    const theirs = base.grade === 3 ? 4 : 3;
    const first = await publish(tutor, "Essay", ben.id, { grade: theirs });
    expect(first.kind).toBe("published");
    const late = await publish(
      grader,
      "Essay",
      ben.id,
      { grade: 9 },
      { bases: { [ben.id]: base } },
    );
    expect(late).toMatchObject({ kind: "conflict", standings: { [ben.id]: { grade: theirs } } });
  });

  it("grades a scale and someone who handed in nothing", async () => {
    const talk = named("Talk");
    if (talk.grade.kind !== "scale") throw new Error("not a scale");
    expect(await fetchScale(tutor, talk.grade.scaleId)).toHaveLength(4);
    const cleo = await person("Talk", "Cleo");
    const outcome = await publish(grader, "Talk", cleo.id, { grade: 3 });
    expect(outcome.kind).toBe("published");
  });

  it("grades a team member by member, handed in or not", async () => {
    for (const name of ["Team project", "Team talk"]) {
      const members = (await fetchParticipants(grader, named(name).id)).filter((p) => p.groupId);
      expect(members).toHaveLength(2);
      const bases: Record<number, Standing> = {};
      for (const m of members) bases[m.id] = await fetchStanding(grader, named(name), m.id);
      const outcome = await publish(
        grader,
        name,
        members[0]?.id ?? 0,
        { grade: 8, comment: "<p>Team</p>" },
        {
          userIds: members.map((m) => m.id),
          bases,
        },
      );
      expect(outcome.kind).toBe("published");
      for (const member of members) {
        const now = await fetchStanding(grader, named(name), member.id);
        expect(now).toMatchObject({ grade: 8, comment: "<p>Team</p>" });
      }
    }
  });

  it("keeps blind names hidden and still reads the grade back", async () => {
    const all = await fetchParticipants(grader, named("Blind exam").id);
    expect(all.every((each) => each.name.startsWith("Participant") && each.blindId > 0)).toBe(true);
    const writer = all.find((each) => each.submitted);
    if (!writer) throw new Error("nobody handed in");
    const outcome = await publish(grader, "Blind exam", writer.id, { grade: 11 });
    expect(outcome.kind).toBe("published");
    const status = await fetchSubmissionStatus(grader, named("Blind exam").id, {
      userId: writer.id,
    });
    expect(currentSubmission(named("Blind exam"), status)?.text?.value).toContain("Anonyme");
  });

  it("tells rubric assignments apart and never deletes their grade", async () => {
    const rubric = named("Rubric report");
    expect(await fetchMethod(grader, rubric.cmid)).toBe("advanced");
    expect(await fetchMethod(grader, named("Essay").cmid)).toBe("simple");
    expect(await fetchMethod(tutor, rubric.cmid)).toBe("unknown");
    const anna = await person("Rubric report", "Anna");
    expect((await fetchStanding(grader, rubric, anna.id)).grade).toBe(100);
    for (const method of ["advanced", "unknown"] as const) {
      const outcome = await publish(tutor, "Rubric report", anna.id, { comment: "x" }, { method });
      expect(outcome.kind).toBe("refused");
    }
    const ben = await person("Rubric report", "Ben");
    const tried = await publish(
      tutor,
      "Rubric report",
      ben.id,
      { grade: 50 },
      { method: "unknown" },
    );
    expect(tried).toMatchObject({ kind: "failed", reason: "not-taken" });
    const comment = await publish(
      grader,
      "Rubric report",
      ben.id,
      { comment: "<p>nur Text</p>" },
      { method: "advanced" },
    );
    expect(comment.kind).toBe("published");
    expect((await fetchStanding(grader, rubric, anna.id)).grade).toBe(100);
  });

  it("leaves marking workflow to Moodle", async () => {
    expect(named("Workflow paper").markingWorkflow).toBe(true);
  });
});
