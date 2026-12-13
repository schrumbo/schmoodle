import { describe, expect, it } from "vitest";
import type { Target } from "../../src/core/news/load";
import { isDone } from "../../src/core/news/send";
import { newsState } from "../../src/ui/news/state.svelte";
import { App } from "../../src/ui/state/app.svelte";
import { host } from "../stubs/host";
import { memory } from "../stubs/storage";
import { fakeMoodle } from "./moodle";

const SEND = "core_message_send_instant_messages";
const POST = "mod_forum_add_discussion";

const algorithms: Target = {
  courseId: 1,
  name: "Algorithms",
  shortName: "ALG",
  forumId: 5,
  message: true,
  date: true,
};

async function setup() {
  const moodle = fakeMoodle();
  const ui = host();
  const storage = memory();
  const app = new App(ui, moodle.http, storage, () => undefined);
  app.signIn.address = "moodle.example.org";
  await app.signIn.find();
  app.signIn.username = "teacher";
  await app.signIn.withPassword("secret");
  const news = newsState(app);
  await news.load();
  const write = (kind: "announcement" | "message") => {
    news.edit({ courseId: 1, kind, title: "Exam", body: "Friday" });
    return news.draft;
  };
  const reopen = async () => {
    const next = newsState(new App(ui, moodle.http, storage, () => undefined));
    await next.load();
    return next;
  };
  return { moodle, ui, app, news, write, reopen };
}

describe("sending", () => {
  it("names course, title and audience before anything is written", async () => {
    const { moodle, ui, news, write } = await setup();
    ui.answer = false;
    await news.send(algorithms, write("message"));
    expect(ui.asked[0]?.lines).toEqual([
      "Course: Algorithms",
      "Title: Exam",
      "Each gets a personal message: 3 people.",
    ]);
    expect(moodle.writes(SEND)).toBe(0);
    expect(news.draft.title).toBe("Exam");
    expect(news.job).toBeNull();
  });

  it("sends once however often the button is pressed", async () => {
    const { moodle, news, write } = await setup();
    const draft = write("announcement");
    await Promise.all([news.send(algorithms, draft), news.send(algorithms, draft)]);
    expect(moodle.writes(POST)).toBe(1);
    expect(news.sent?.job.title).toBe("Exam");
    expect(news.draft).toMatchObject({ title: "", body: "", courseId: 1 });
  });

  it("keeps draft and unfinished send across a restart, and finishes it", async () => {
    const { moodle, news, write, reopen } = await setup();
    moodle.lose(POST, "before");
    await news.send(algorithms, write("announcement"));
    expect(news.sent).toBeNull();
    const next = await reopen();
    expect(next.draft.body).toBe("Friday");
    expect(next.job && isDone(next.job)).toBe(false);
    await next.send(algorithms, next.draft);
    expect(moodle.writes(POST)).toBe(1);
    await next.retry();
    expect(moodle.state.discussions).toHaveLength(1);
    expect(next.job).toBeNull();
    expect(next.draft.body).toBe("");
  });

  it("keeps the draft when nothing could be started", async () => {
    const { moodle, news, write } = await setup();
    moodle.lose("mod_forum_get_forum_discussions", "before");
    await news.send(algorithms, write("announcement"));
    expect(news.error).toContain("cannot be reached");
    expect(news.job).toBeNull();
    expect(news.draft.body).toBe("Friday");
  });

  it("goes back to a draft aimed only at whoever is missing", async () => {
    const { moodle, news, write } = await setup();
    moodle.state.refused.add(12);
    await news.send(algorithms, write("message"));
    await news.backToDraft();
    expect(news.job).toBeNull();
    expect(news.draft).toMatchObject({ audience: "pick", picked: [12], body: "Friday" });
  });

  it("warns before going back when it may already be there", async () => {
    const { moodle, ui, news, write } = await setup();
    moodle.lose(POST, "after");
    moodle.lose("mod_forum_get_forum_discussions", "before", 0);
    const draft = write("announcement");
    const sending = news.send(algorithms, draft);
    await sending;
    expect(news.job).toBeNull();
    moodle.lose(POST, "before");
    await news.send(algorithms, write("announcement"));
    ui.answer = false;
    await news.backToDraft();
    expect(ui.asked.at(-1)?.lines[0]).toContain("may already be");
    expect(news.job).not.toBeNull();
  });

  it("drops the job but keeps the draft when the user gives up", async () => {
    const { moodle, news, write } = await setup();
    moodle.lose(POST, "refuse");
    await news.send(algorithms, write("announcement"));
    await news.backToDraft();
    expect(news.job).toBeNull();
    expect(news.draft.body).toBe("Friday");
  });

  it("sends a message's title as its first line", async () => {
    const { moodle, news, write } = await setup();
    await news.send(algorithms, write("message"));
    expect(moodle.state.messages[0]?.smallmessage).toBe(
      "<p><strong>Exam</strong></p>\n<p>Friday</p>",
    );
  });

  it("discards a draft only after asking", async () => {
    const { ui, news, write } = await setup();
    write("message");
    ui.answer = false;
    await news.discard();
    expect(news.draft.title).toBe("Exam");
    ui.answer = true;
    await news.discard();
    expect(news.draft.title).toBe("");
  });
});

describe("reading", () => {
  it("marks a notification read in Moodle and in what is shown", async () => {
    const { moodle, news } = await setup();
    moodle.state.notices.push({ id: 3, subject: "Graded", read: false, contexturl: "" });
    await news.feed.refresh();
    const notice = news.feed.value?.notices[0];
    if (!notice) throw new Error("no notice");
    await news.markRead({ ...notice, kind: "notice", unread: true });
    expect(moodle.state.notices[0]?.read).toBe(true);
    expect(news.feed.value?.notices[0]?.read).toBe(true);
  });

  it("keeps a notification unread when Moodle cannot be told", async () => {
    const { moodle, news } = await setup();
    moodle.state.notices.push({ id: 3, subject: "Graded", read: false, contexturl: "" });
    await news.feed.refresh();
    const notice = news.feed.value?.notices[0];
    if (!notice) throw new Error("no notice");
    moodle.lose("core_message_mark_notification_read", "before");
    await news.markRead({ ...notice, kind: "notice", unread: true });
    expect(news.feed.value?.notices[0]?.read).toBe(false);
  });

  it("remembers opened announcements across a restart", async () => {
    const { news, reopen } = await setup();
    const item = {
      kind: "announcement" as const,
      id: 40,
      modified: 1000,
      unreadPosts: 0,
      notices: [],
      unread: true,
    };
    await news.markRead(item as unknown as Parameters<typeof news.markRead>[0]);
    await new Promise((done) => setTimeout(done, 0));
    expect((await reopen()).seen).toEqual({ 40: 1000 });
  });
});
