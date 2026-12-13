import { describe, expect, it } from "vitest";
import { NO_CHANGES, type Draft } from "../../src/core/assignments/plan";
import {
  fingerprint,
  sendForGrading,
  sendSubmission,
  takeBack,
} from "../../src/core/assignments/submit";
import { currentSubmission, parseSubmissionStatus } from "../../src/core/moodle/assignments";
import { assignment, FakeMoodle, sendDeps, stored } from "./fake";

const sheet = assignment();

const seen = (moodle: FakeMoodle) =>
  fingerprint(currentSubmission(sheet, parseSubmissionStatus(moodle.status())));

const adding = (...paths: string[]): Draft => ({
  ...NO_CHANGES,
  added: paths.map((path) => ({ path, name: path })),
});

function handedIn(): FakeMoodle {
  const moodle = new FakeMoodle();
  moodle.state = "submitted";
  moodle.files = [stored("old.md", "old"), stored("deep.md", "deep", "/sub/")];
  moodle.text = '<p>Hello <img src="@@PLUGINFILE@@/x.png"></p>';
  moodle.textFiles = [stored("x.png", "picture")];
  return moodle;
}

const contents = (moodle: FakeMoodle) => ({
  files: moodle.files.map((file) => `${file.path}${file.name}=${file.content}`).sort(),
  text: moodle.text,
  textFiles: moodle.textFiles.map((file) => `${file.name}=${file.content}`),
});

describe("sending a submission", () => {
  it("keeps every file, folder, text and embedded picture when a file is added", async () => {
    const moodle = handedIn();
    const before = contents(moodle);
    const outcome = await sendSubmission(
      sendDeps(moodle, { "new.md": "new" }),
      sheet,
      seen(moodle),
      adding("new.md"),
    );
    expect(outcome.kind).toBe("done");
    expect(contents(moodle)).toEqual({
      ...before,
      files: ["/new.md=new", "/old.md=old", "/sub/deep.md=deep"],
    });
  });

  it("leaves the files alone when only the text changes", async () => {
    const moodle = handedIn();
    const outcome = await sendSubmission(sendDeps(moodle), sheet, seen(moodle), {
      ...NO_CHANGES,
      text: { mode: "write", markdown: "Fresh", source: "" },
    });
    expect(outcome.kind).toBe("done");
    expect(moodle.saved[0]?.["plugindata"]).not.toHaveProperty("files_filemanager");
    expect(contents(moodle)).toEqual({
      files: ["/old.md=old", "/sub/deep.md=deep"],
      text: "<p>Fresh</p>",
      textFiles: [],
    });
  });

  it("removes only what was asked, and can remove the text", async () => {
    const moodle = handedIn();
    const outcome = await sendSubmission(sendDeps(moodle), sheet, seen(moodle), {
      ...NO_CHANGES,
      removed: ["/old.md"],
      text: { mode: "remove" },
    });
    expect(outcome.kind).toBe("done");
    expect(contents(moodle)).toEqual({ files: ["/sub/deep.md=deep"], text: "", textFiles: [] });
  });

  it.each(["download", "upload", "save"] as const)(
    "changes nothing when %s fails",
    async (step) => {
      const moodle = handedIn();
      const before = contents(moodle);
      moodle.fail[step] = true;
      await expect(
        sendSubmission(
          sendDeps(moodle, { "new.md": "new" }),
          sheet,
          seen(moodle),
          adding("new.md"),
        ),
      ).rejects.toMatchObject({ kind: "offline" });
      expect(contents(moodle)).toEqual(before);
      expect(moodle.saved).toEqual([]);
    },
  );

  it("does not save when a kept file arrives short", async () => {
    const moodle = handedIn();
    const deps = sendDeps(moodle, { "new.md": "new" });
    const client = deps.client;
    client.download = () => Promise.resolve(new ArrayBuffer(1));
    await expect(sendSubmission(deps, sheet, seen(moodle), adding("new.md"))).rejects.toThrow();
    expect(moodle.saved).toEqual([]);
  });

  it("sends nothing when Moodle changed since the user looked", async () => {
    const moodle = handedIn();
    const old = seen(moodle);
    moodle.modified += 1;
    await expect(
      sendSubmission(sendDeps(moodle, { "new.md": "new" }), sheet, old, adding("new.md")),
    ).resolves.toEqual({ kind: "changed" });
    expect(moodle.saved).toEqual([]);
  });

  it("notices a change that happens while it uploads", async () => {
    const moodle = handedIn();
    const old = seen(moodle);
    moodle.beforeStatus = (count) => {
      if (count === 2) moodle.modified += 1;
    };
    await expect(
      sendSubmission(sendDeps(moodle, { "new.md": "new" }), sheet, old, adding("new.md")),
    ).resolves.toEqual({ kind: "changed" });
    expect(moodle.saved).toEqual([]);
  });

  it("sends nothing when the assignment has closed", async () => {
    const moodle = handedIn();
    moodle.canEdit = false;
    await expect(
      sendSubmission(sendDeps(moodle, { "new.md": "new" }), sheet, seen(moodle), adding("new.md")),
    ).resolves.toEqual({ kind: "closed" });
    expect(moodle.saved).toEqual([]);
  });

  it("refuses a file that is gone from the vault or too big", async () => {
    const moodle = new FakeMoodle();
    await expect(
      sendSubmission(
        sendDeps(moodle, { "big.md": "x".repeat(101) }),
        sheet,
        "",
        adding("big.md", "gone.md"),
      ),
    ).resolves.toEqual({
      kind: "invalid",
      problems: [
        { kind: "too-big", name: "big.md", max: 100 },
        { kind: "missing", name: "gone.md" },
      ],
    });
    expect(moodle.saved).toEqual([]);
  });

  it("reports when Moodle silently drops a file", async () => {
    const moodle = handedIn();
    moodle.maxFiles = 2;
    const outcome = await sendSubmission(
      sendDeps(moodle, { "new.md": "new" }),
      sheet,
      seen(moodle),
      adding("new.md"),
    );
    expect(outcome).toEqual({ kind: "mismatch" });
  });

  it("passes on Moodle's objection and says nothing changed", async () => {
    const moodle = handedIn();
    moodle.objection = "Too many words";
    await expect(
      sendSubmission(sendDeps(moodle, { "new.md": "new" }), sheet, seen(moodle), adding("new.md")),
    ).resolves.toEqual({ kind: "rejected", reasons: ["Too many words"], untouched: true });
  });

  it("finds out that a save went through although the answer was lost", async () => {
    const moodle = handedIn();
    moodle.fail.saveAfter = true;
    const outcome = await sendSubmission(
      sendDeps(moodle, { "new.md": "new" }),
      sheet,
      seen(moodle),
      adding("new.md"),
    );
    expect(outcome.kind).toBe("done");
  });

  it("says so when Moodle cannot be asked afterwards", async () => {
    const moodle = handedIn();
    moodle.fail.status = true;
    await expect(
      sendSubmission(sendDeps(moodle, { "new.md": "new" }), sheet, seen(moodle), adding("new.md")),
    ).resolves.toEqual({ kind: "unconfirmed" });
  });
});

describe("submitting and taking back", () => {
  it("submits the draft the user saw, and no other", async () => {
    const moodle = handedIn();
    moodle.state = "draft";
    moodle.drafts = true;
    const old = seen(moodle);
    const drafts = assignment({ submissionDrafts: true });
    moodle.modified += 1;
    await expect(sendForGrading(sendDeps(moodle), drafts, old, true)).resolves.toEqual({
      kind: "changed",
    });
    await expect(
      sendForGrading(sendDeps(moodle), drafts, seen(moodle), true),
    ).resolves.toMatchObject({ kind: "done" });
    expect(moodle.state).toBe("submitted");
  });

  it("removes the submission the user saw, and no other", async () => {
    const moodle = handedIn();
    const old = seen(moodle);
    moodle.modified += 1;
    await expect(takeBack(sendDeps(moodle), sheet, old)).resolves.toEqual({ kind: "changed" });
    expect(moodle.files).toHaveLength(2);
    await expect(takeBack(sendDeps(moodle), sheet, seen(moodle))).resolves.toMatchObject({
      kind: "done",
    });
    expect(moodle.files).toEqual([]);
  });
});
