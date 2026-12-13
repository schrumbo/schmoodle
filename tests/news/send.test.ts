import { describe, expect, it } from "vitest";
import {
  deliver,
  isDone,
  moodleOutlet,
  prepare,
  unsent,
  type Job,
  type Plan,
} from "../../src/core/news/send";
import { fakeMoodle, ME } from "./moodle";

const SEND = "core_message_send_instant_messages";
const SENT = "core_message_get_messages";
const POST = "mod_forum_add_discussion";
const POSTS = "mod_forum_get_forum_discussions";
const ADD = "core_calendar_create_calendar_events";

const base = { courseId: 1, courseName: "Algorithms", title: "Exam", html: "<p>Friday</p>" };
const message: Plan = {
  ...base,
  kind: "message",
  recipients: [
    { id: 11, name: "Mika" },
    { id: 12, name: "Jürgen" },
  ],
};
const announcement: Plan = { ...base, kind: "announcement", forumId: 5 };
const date: Plan = { ...base, kind: "date", start: 1_900_000_000, duration: 3600 };

async function setup(plan: Plan) {
  const moodle = fakeMoodle();
  const outlet = moodleOutlet(moodle.client, ME);
  const saved: Job[] = [];
  const save = (job: Job) => {
    saved.push(job);
    return Promise.resolve();
  };
  const start = () => prepare(outlet, plan);
  const run = (job: Job) => deliver(outlet, job, save);
  return { moodle, outlet, saved, save, start, run };
}

describe("messages", () => {
  it("arrive once and are read back", async () => {
    const { moodle, start, run } = await setup(message);
    const job = await run(await start());
    expect(isDone(job)).toBe(true);
    expect(moodle.state.messages.map((each) => each.useridto)).toEqual([11, 12]);
  });

  it("list who did not get them, and a retry writes only to those", async () => {
    const { moodle, start, run } = await setup(message);
    moodle.state.refused.add(12);
    const first = await run(await start());
    expect(isDone(first)).toBe(false);
    expect(unsent(first)).toMatchObject([{ id: 12, reason: "Cannot be messaged" }]);
    moodle.state.refused.clear();
    const second = await run(first);
    expect(isDone(second)).toBe(true);
    expect(moodle.state.messages.map((each) => each.useridto)).toEqual([11, 12]);
  });

  it("are not sent twice when the answer is lost", async () => {
    const { moodle, start, run } = await setup(message);
    moodle.lose(SEND, "after", 2);
    const first = await run(await start());
    expect(isDone(first)).toBe(true);
    await run(first);
    expect(moodle.state.messages).toHaveLength(2);
    expect(moodle.writes(SEND)).toBe(2);
  });

  it("are not sent again while Moodle cannot say what arrived", async () => {
    const { moodle, start, run } = await setup(message);
    const job = await start();
    moodle.lose(SEND, "after", 2);
    moodle.lose(SENT, "before", 2);
    const first = await run(job);
    expect(isDone(first)).toBe(false);
    expect(first.trouble?.kind).toBe("offline");
    const second = await run(first);
    expect(moodle.writes(SEND)).toBe(2);
    const third = await run(second);
    expect(isDone(third)).toBe(true);
    expect(moodle.state.messages).toHaveLength(2);
  });

  it("are sent by a retry when they never arrived", async () => {
    const { moodle, start, run } = await setup(message);
    moodle.lose(SEND, "before", 2);
    const first = await run(await start());
    expect(unsent(first)).toHaveLength(2);
    expect(isDone(await run(first))).toBe(true);
    expect(moodle.state.messages).toHaveLength(2);
  });

  it("do not count an identical older message as sent", async () => {
    const { moodle, start, run } = await setup(message);
    moodle.state.messages.push({ id: 1, useridto: 11, smallmessage: base.html });
    await run(await start());
    expect(moodle.state.messages.filter((each) => each.useridto === 11)).toHaveLength(2);
  });

  it("are recognised after a crash before the answers were saved", async () => {
    const { moodle, outlet, start } = await setup(message);
    let kept: Job | undefined;
    const crash = deliver(outlet, await start(), (job) => {
      if (moodle.writes(SEND)) return Promise.reject(new Error("disk full"));
      kept = job;
      return Promise.resolve();
    });
    await expect(crash).rejects.toThrow("disk full");
    const resumed = await deliver(outlet, kept as Job, () => Promise.resolve());
    expect(isDone(resumed)).toBe(true);
    expect(moodle.state.messages.map((each) => each.useridto).sort()).toEqual([11, 12]);
  });

  it("stop at the first lost request, without hammering a Moodle that is away", async () => {
    const many: Plan = {
      ...base,
      kind: "message",
      recipients: Array.from({ length: 30 }, (_, at) => ({ id: 100 + at, name: `S${at}` })),
    };
    const { moodle, start, run } = await setup(many);
    moodle.lose(SEND, "before", 30);
    const job = await run(await start());
    expect(moodle.writes(SEND)).toBeLessThan(5);
    expect(unsent(job)).toHaveLength(30);
  });

  it("go to everyone, one request each", async () => {
    const many: Plan = {
      ...base,
      kind: "message",
      recipients: Array.from({ length: 45 }, (_, at) => ({ id: 100 + at, name: `S${at}` })),
    };
    const { moodle, start, run } = await setup(many);
    expect(isDone(await run(await start()))).toBe(true);
    expect(moodle.writes(SEND)).toBe(45);
  });
});

describe.each([
  ["announcement", announcement, POST, POSTS],
  ["date", date, ADD, "core_calendar_get_calendar_events"],
] as const)("%s", (_, plan, write, read) => {
  it("is saved first, written once and read back", async () => {
    const { moodle, saved, start, run } = await setup(plan);
    const job = await run(await start());
    expect(isDone(job)).toBe(true);
    expect(saved[0]).toMatchObject({ attempted: true, createdId: 0 });
    await run(job);
    expect(moodle.writes(write)).toBe(1);
  });

  it("is found instead of written again when the answer is lost", async () => {
    const { moodle, start, run } = await setup(plan);
    moodle.lose(write, "after");
    expect(isDone(await run(await start()))).toBe(true);
    expect(moodle.writes(write)).toBe(1);
  });

  it("is not written again while it cannot be looked for", async () => {
    const { moodle, start, run } = await setup(plan);
    const job = await start();
    moodle.lose(write, "after");
    moodle.lose(read, "before", 2);
    const first = await run(job);
    expect(isDone(first)).toBe(false);
    const second = await run(first);
    expect(isDone(second)).toBe(false);
    expect(isDone(await run(second))).toBe(true);
    expect(moodle.writes(write)).toBe(1);
  });

  it("is never written again once Moodle accepted it", async () => {
    const { moodle, start, run } = await setup(plan);
    const job = await start();
    moodle.lose(read, "before");
    const first = await run(job);
    expect(isDone(first)).toBe(false);
    moodle.state.discussions = [];
    moodle.state.events = [];
    await run(await run(first));
    expect(moodle.writes(write)).toBe(1);
  });

  it("says why Moodle refused and writes it on the next try", async () => {
    const { moodle, start, run } = await setup(plan);
    moodle.lose(write, "refuse");
    const first = await run(await start());
    expect(first.trouble).toMatchObject({ kind: "denied", detail: "Not allowed" });
    expect(isDone(await run(first))).toBe(true);
  });

  it("does not take an older entry of the same title for its own", async () => {
    const { moodle, start, run } = await setup(plan);
    await run(await start());
    await run(await start());
    expect(moodle.writes(write)).toBe(2);
  });

  it("writes nothing when what exists cannot be read", async () => {
    const { moodle, start } = await setup(plan);
    moodle.lose(read, "before");
    await expect(start()).rejects.toMatchObject({ kind: "offline" });
    expect(moodle.writes(write)).toBe(0);
  });
});
