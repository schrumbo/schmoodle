import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOverview } from "../../src/core/assignments/overview";
import { NO_CHANGES } from "../../src/core/assignments/plan";
import {
  fingerprint,
  sendForGrading,
  sendSubmission,
  takeBack,
  type SendDeps,
} from "../../src/core/assignments/submit";
import {
  currentSubmission,
  fetchAssignments,
  fetchSubmissionStatus,
  saveSubmission,
  submitForGrading,
  type Assignment,
} from "../../src/core/moodle/assignments";
import { fetchActionEvents } from "../../src/core/moodle/calendar";
import type { MoodleClient } from "../../src/core/moodle/client";
import { record, text } from "../../src/core/moodle/parse";
import { bytes, vault } from "../stubs/storage";
import { signIn, site, type Account } from "./moodle";

interface Person {
  readonly client: MoodleClient;
  readonly userId: number;
}

const people = {} as Record<Account, Person>;
let all: Assignment[] = [];

const named = (name: string) => {
  const found = all.find((assignment) => assignment.name === name);
  if (!found) throw new Error(`seed dev/moodle/seed.d/assignments.php first: ${name}`);
  return found;
};

const raw = async (who: Person, assignment: Assignment) =>
  currentSubmission(
    assignment,
    await fetchSubmissionStatus(who.client, assignment.id, { raw: true }),
  );

async function reset(who: Person, assignment: Assignment): Promise<void> {
  await people.teacher.client.call("mod_assign_revert_submissions_to_draft", {
    assignmentid: assignment.id,
    userids: [who.userId],
  });
  await who.client.call("mod_assign_remove_submission", {
    userid: who.userId,
    assignid: assignment.id,
  });
}

function deps(who: Person, files: Record<string, string> = {}): SendDeps {
  const disk = vault();
  for (const [path, content] of Object.entries(files)) disk.files.set(path, content);
  return {
    client: who.client,
    userId: who.userId,
    vault: disk,
    render: (markdown) => Promise.resolve(`<p>${markdown}</p>`),
  };
}

const added = (...paths: string[]) => paths.map((path) => ({ path, name: path }));

async function read(who: Person, url: string): Promise<string> {
  return new TextDecoder().decode(await who.client.download(url));
}

async function userContext(who: Person): Promise<{ itemId: number; address: string }> {
  const itemId = await who.client.upload([
    { filename: "bild.png", data: bytes("not really a png") },
  ]);
  const answer = record(
    await who.client.call("core_files_get_files", {
      contextid: -1,
      component: "user",
      filearea: "draft",
      itemid: itemId,
      filepath: "/",
      filename: "",
      contextlevel: "user",
      instanceid: who.userId,
    }),
  );
  const url = text(record((answer["files"] as unknown[])[0])["url"]);
  const marker = `/user/draft/${itemId}/`;
  return { itemId, address: url.slice(0, url.indexOf(marker) + marker.length) };
}

beforeAll(async () => {
  for (const name of ["teacher", "student1", "student2"] as const) {
    people[name] = await signIn(name);
  }
  all = await fetchAssignments(people.student1.client);
  for (const name of ["Essay mit Erklärung", "Gruppenprojekt", "Nur ein PDF"]) {
    await reset(people.student1, named(name));
  }
});

afterAll(async () => {
  for (const name of ["Essay mit Erklärung", "Gruppenprojekt", "Nur ein PDF"]) {
    await reset(people.student1, named(name));
  }
});

describe("reading", () => {
  it("lists assignments with their limits, grading and statement", () => {
    expect(named("Essay mit Erklärung")).toMatchObject({
      courseShortName: "ALG1",
      submissionDrafts: true,
      requiresStatement: true,
      grade: { kind: "points", max: 100 },
      files: { maxFiles: 2, maxBytes: 1_048_576, types: [] },
      onlineText: { wordLimit: 0 },
    });
    expect(named("Essay mit Erklärung").statement).toContain("own work");
    expect(named("Essay mit Erklärung").intro).toContain("<strong>Sortierverfahren</strong>");
    expect(named("Nur ein PDF")).toMatchObject({
      files: { maxFiles: 1, maxBytes: 102_400, types: [".pdf"] },
      onlineText: null,
    });
    expect(named("Gruppenprojekt")).toMatchObject({ teamSubmission: true });
    expect(named("Vortrag (Skala)").grade).toMatchObject({ kind: "scale" });
  });

  it("can be limited to courses", async () => {
    const id = named("Messprotokoll").courseId;
    const some = await fetchAssignments(people.student1.client, [id]);
    expect(some.map((assignment) => assignment.courseId)).toEqual(some.map(() => id));
  });

  it("reads a graded submission with feedback", async () => {
    const assignment = named("Messprotokoll");
    const status = await fetchSubmissionStatus(people.student1.client, assignment.id);
    expect(status.gradingSummary).toBeNull();
    expect(status.lastAttempt).toMatchObject({ graded: true, gradingStatus: "graded" });
    expect(currentSubmission(assignment, status)?.files.map((file) => file.name)).toEqual([
      "Protokoll Muster.md",
    ]);
    expect(status.feedback).toMatchObject({ grade: 85, gradeText: "85.00 / 100.00" });
    expect(status.feedback?.comments?.value).toContain("Fehlerrechnung");
    expect(status.feedback?.files.map((file) => file.name)).toEqual(["Korrektur.txt"]);
    const [file] = status.feedback?.files ?? [];
    await expect(read(people.student1, file?.url ?? "")).resolves.toContain("Einheit");
  });

  it("words a scale grade", async () => {
    const status = await fetchSubmissionStatus(people.student1.client, named("Vortrag (Skala)").id);
    expect(status.feedback).toMatchObject({ grade: 3, gradeText: "Gut" });
  });

  it("gives a grader the summary, and another user's state", async () => {
    const id = named("Messprotokoll").id;
    const own = await fetchSubmissionStatus(people.teacher.client, id);
    expect(own.gradingSummary).toMatchObject({ participants: 3 });
    const other = await fetchSubmissionStatus(people.teacher.client, id, {
      userId: people.student1.userId,
    });
    expect(other.lastAttempt?.submission?.userId).toBe(people.student1.userId);
  });

  it("finds calendar actions that are not assignments", async () => {
    const now = Math.floor(Date.now() / 1000);
    const events = await fetchActionEvents(people.student1.client, now - 86_400, now + 30 * 86_400);
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          module: "choice",
          activityName: "Termin für die Sprechstunde",
          url: expect.stringContaining(`${site.address}/mod/choice/`) as string,
        }),
      ]),
    );
  });

  it("builds the start page for a student and leaves graded courses out for the teacher", async () => {
    const now = Math.floor(Date.now() / 1000);
    const mine = await loadOverview(people.student1.client, people.student1.userId, now);
    expect(mine.items.find((item) => item.name === "Messprotokoll")).toMatchObject({
      done: true,
      gradeText: "85.00 / 100.00",
      hasComments: true,
    });
    expect(mine.items.find((item) => item.name === "Reflexion zur Vorlesung")).toMatchObject({
      done: false,
      canEdit: true,
    });
    expect(mine.items.find((item) => item.name === "Abgabe mit Frist")).toMatchObject({
      canEdit: false,
      blocked: "closed",
    });
    expect(mine.unchecked).toBe(0);
    const theirs = await loadOverview(people.teacher.client, people.teacher.userId, now);
    expect(theirs.grades).toBe(true);
    expect(theirs.items).toEqual([]);
  });
});

describe("handing in", () => {
  it("keeps files and text with embedded files while adding, changing and removing", async () => {
    const who = people.student1;
    const assignment = named("Essay mit Erklärung");
    const draft = await userContext(who);
    const files = await who.client.upload([
      { filename: "alt.md", data: bytes("alt"), filepath: "/Ordner/" },
    ]);
    await expect(
      saveSubmission(who.client, assignment.id, {
        filesItemId: files,
        text: {
          value: `<p>Text mit Bild <img src="${draft.address}bild.png" alt="b"></p>`,
          format: 1,
          itemId: draft.itemId,
        },
      }),
    ).resolves.toEqual([]);
    const start = await raw(who, assignment);
    expect(start?.text?.value).toContain('src="@@PLUGINFILE@@/bild.png"');
    expect(start?.textFiles.map((file) => file.name)).toEqual(["bild.png"]);
    expect(start?.files).toMatchObject([{ name: "alt.md", path: "/Ordner/" }]);

    const first = await sendSubmission(
      deps(who, { "Neu & gut.md": "neu" }),
      assignment,
      fingerprint(start),
      { ...NO_CHANGES, added: added("Neu & gut.md") },
    );
    expect(first.kind).toBe("done");
    const two = await raw(who, assignment);
    expect(two?.files.map((file) => `${file.path}${file.name}`).sort()).toEqual([
      "/Neu  gut.md",
      "/Ordner/alt.md",
    ]);
    expect(two?.text?.value).toBe(start?.text?.value);
    expect(two?.textFiles.map((file) => file.name)).toEqual(["bild.png"]);
    await expect(read(who, two?.textFiles[0]?.url ?? "")).resolves.toBe("not really a png");
    const kept = two?.files.find((file) => file.name === "alt.md");
    await expect(read(who, kept?.url ?? "")).resolves.toBe("alt");

    const second = await sendSubmission(deps(who), assignment, fingerprint(two), {
      ...NO_CHANGES,
      text: { mode: "write", markdown: "Ganz neuer Text", source: "" },
    });
    expect(second.kind).toBe("done");
    const rewritten = await raw(who, assignment);
    expect(rewritten?.text?.value).toBe("<p>Ganz neuer Text</p>");
    expect(rewritten?.textFiles).toEqual([]);
    expect(rewritten?.files).toEqual(two?.files);

    const third = await sendSubmission(deps(who), assignment, fingerprint(rewritten), {
      ...NO_CHANGES,
      removed: ["/Neu  gut.md"],
      text: { mode: "remove" },
    });
    expect(third.kind).toBe("done");
    const last = await raw(who, assignment);
    expect(last?.files.map((file) => file.name)).toEqual(["alt.md"]);
    expect(last?.text).toBeNull();
    expect(last?.state).toBe("draft");

    await expect(
      sendSubmission(deps(who), assignment, fingerprint(two), {
        ...NO_CHANGES,
        removed: ["/Ordner/alt.md"],
      }),
    ).resolves.toEqual({ kind: "changed" });
  });

  it("submits only with the statement accepted, then is closed until reverted", async () => {
    const who = people.student1;
    const assignment = named("Essay mit Erklärung");
    const draft = await raw(who, assignment);
    await expect(
      sendForGrading(deps(who), assignment, fingerprint(draft), false),
    ).resolves.toMatchObject({ kind: "rejected", untouched: true });
    await expect(
      sendForGrading(deps(who), assignment, fingerprint(draft), true),
    ).resolves.toMatchObject({ kind: "done" });
    const submitted = await raw(who, assignment);
    expect(submitted?.state).toBe("submitted");
    await expect(submitForGrading(who.client, assignment.id, true)).resolves.not.toEqual([]);
    await expect(
      sendSubmission(deps(who, { "x.md": "x" }), assignment, fingerprint(submitted), {
        ...NO_CHANGES,
        added: added("x.md"),
      }),
    ).resolves.toEqual({ kind: "closed" });
  });

  it("takes a submission back", async () => {
    const who = people.student1;
    const assignment = named("Essay mit Erklärung");
    await people.teacher.client.call("mod_assign_revert_submissions_to_draft", {
      assignmentid: assignment.id,
      userids: [who.userId],
    });
    const draft = await raw(who, assignment);
    await expect(takeBack(deps(who), assignment, fingerprint(draft))).resolves.toMatchObject({
      kind: "done",
    });
    const gone = await raw(who, assignment);
    expect(gone?.files ?? []).toEqual([]);
    expect(gone?.text ?? null).toBeNull();
  });

  it("hands in one PDF, replacing it by name", async () => {
    const who = people.student1;
    const assignment = named("Nur ein PDF");
    const send = async (content: string) =>
      sendSubmission(
        deps(who, { "Blatt.pdf": content }),
        assignment,
        fingerprint(await raw(who, assignment)),
        { ...NO_CHANGES, added: added("Blatt.pdf") },
      );
    await expect(send("eins")).resolves.toMatchObject({ kind: "done" });
    await expect(send("zweite Fassung")).resolves.toMatchObject({ kind: "done" });
    const now = await raw(who, assignment);
    expect(now).toMatchObject({ state: "submitted", files: [{ name: "Blatt.pdf" }] });
    await expect(read(who, now?.files[0]?.url ?? "")).resolves.toBe("zweite Fassung");
  });

  it("shares a team submission and notices a teammate's change", async () => {
    const assignment = named("Gruppenprojekt");
    const seen = fingerprint(await raw(people.student1, assignment));
    const theirs = await sendSubmission(
      deps(people.student2, { "Team.md": "von student2" }),
      assignment,
      fingerprint(await raw(people.student2, assignment)),
      { ...NO_CHANGES, added: added("Team.md") },
    );
    expect(theirs.kind).toBe("done");
    await expect(
      sendSubmission(deps(people.student1, { "Mein.md": "von student1" }), assignment, seen, {
        ...NO_CHANGES,
        added: added("Mein.md"),
      }),
    ).resolves.toEqual({ kind: "changed" });
    const shared = await raw(people.student1, assignment);
    expect(shared?.files.map((file) => file.name)).toEqual(["Team.md"]);
    await expect(
      takeBack(deps(people.student1), assignment, fingerprint(shared)),
    ).resolves.toMatchObject({ kind: "done" });
  });
});
