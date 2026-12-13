import { describe, expect, it } from "vitest";
import {
  appended,
  EMPTY_DRAFT,
  embedsFiles,
  outgoingHtml,
  problemOf,
  withoutFrontmatter,
  type Draft,
} from "../../src/core/news/draft";
import { buildFeed, type Announcement } from "../../src/core/news/feed";
import { plainName, webLink } from "../../src/core/news/html";
import { loadFeed, loadTargets } from "../../src/core/news/load";
import { fileName, saveNote } from "../../src/core/news/note";
import { NewsStore, remember } from "../../src/core/news/store";
import { bytes, file, vault } from "../stubs/storage";
import { fakeMoodle, ME } from "./moodle";

const SITE = "https://uni.example/moodle";
const NOW = 2_000_000_000_000;

const announcement: Announcement = {
  id: 1,
  courseId: 1,
  course: "Algorithms",
  shortName: "ALG",
  title: "Exam",
  html: "",
  author: "Toni",
  own: false,
  created: NOW / 1000 - 100,
  modified: NOW / 1000 - 100,
  unreadPosts: 0,
  attachments: [],
};
const data = { announcements: [announcement], notices: [], failed: [], unavailable: [] };
const notice = {
  id: 9,
  title: "New post",
  html: "",
  url: `${SITE}/mod/forum/discuss.php?d=1#p2`,
  urlName: "",
  created: 5,
  read: false,
};

describe("the news list", () => {
  it("shows recent unopened announcements of others as new", () => {
    expect(buildFeed(data, {}, NOW)[0]?.unread).toBe(true);
    expect(buildFeed(data, { 1: announcement.modified }, NOW)[0]?.unread).toBe(false);
    expect(buildFeed(data, {}, NOW + 30 * 86_400_000)[0]?.unread).toBe(false);
    const own = { ...data, announcements: [{ ...announcement, own: true }] };
    expect(buildFeed(own, {}, NOW)[0]?.unread).toBe(false);
  });

  it("follows Moodle's tracking, also after new replies", () => {
    const tracked = { ...data, announcements: [{ ...announcement, unreadPosts: 2 }] };
    expect(buildFeed(tracked, { 1: announcement.modified }, NOW)[0]?.unread).toBe(false);
    expect(buildFeed(tracked, { 1: announcement.modified - 1 }, NOW)[0]?.unread).toBe(true);
  });

  it("folds a notification about a listed announcement into it", () => {
    const items = buildFeed({ ...data, notices: [notice] }, { 1: announcement.modified }, NOW);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ unread: true, notices: [9] });
  });

  it("is newest first", () => {
    const other = { ...notice, url: "", created: NOW / 1000 };
    expect(buildFeed({ ...data, notices: [other] }, {}, NOW).map((item) => item.id)).toEqual([
      9, 1,
    ]);
  });

  it("forgets the oldest opened discussions first", () => {
    const seen = remember(Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [i + 1, 1])), {
      5000: 2,
    });
    expect(Object.keys(seen)).toHaveLength(1000);
    expect(seen).toHaveProperty("5000");
    expect(seen).not.toHaveProperty("1");
  });
});

describe("loading", () => {
  it("keeps the other courses when one forum fails", async () => {
    const moodle = fakeMoodle();
    moodle.state.discussions.push({ discussion: 1, name: "A &amp; B", userid: 2, numunread: 0 });
    moodle.state.brokenForum = 6;
    const feed = await loadFeed(moodle.client, ME);
    expect(feed.announcements.map((each) => each.title)).toEqual(["A & B"]);
    expect(feed.failed).toEqual(["Media"]);
  });

  it("fails as a whole while Moodle is away, so the last state stays", async () => {
    const moodle = fakeMoodle();
    moodle.lose("mod_forum_get_forum_discussions", "before");
    await expect(loadFeed(moodle.client, ME)).rejects.toMatchObject({ kind: "offline" });
  });

  it("says what the site does not offer", async () => {
    const moodle = fakeMoodle();
    moodle.state.functions = ["message_popup_get_popup_notifications"];
    const feed = await loadFeed(moodle.client, ME);
    expect(feed.unavailable).toEqual(["announcements"]);
  });

  it("names what the site does not let apps send, and keeps the rest", async () => {
    const moodle = fakeMoodle();
    moodle.state.functions = ["core_message_send_instant_messages"];
    const { targets, unavailable } = await loadTargets(moodle.client, ME);
    expect(unavailable).toEqual(["announcement", "date"]);
    expect(targets).toMatchObject([
      { message: true, date: false, forumId: 0 },
      { message: true, date: false },
    ]);
  });

  it("offers a student nothing to send", async () => {
    const moodle = fakeMoodle();
    moodle.state.teacher = false;
    await expect(loadTargets(moodle.client, ME)).resolves.toMatchObject({ targets: [] });
  });

  it("offers a teacher what Moodle allows per course", async () => {
    const { targets } = await loadTargets(fakeMoodle().client, ME);
    expect(targets).toMatchObject([
      { courseId: 1, forumId: 5, message: true, date: true },
      { courseId: 2, forumId: 0, message: true, date: true },
    ]);
  });
});

describe("Moodle links and names", () => {
  it.each([
    "javascript:alert(1)",
    "obsidian://open?vault=x",
    "file:///etc/passwd",
    "data:text/html,x",
    "",
  ])("never follows %s", (url) => expect(webLink(url, SITE)).toBeNull());

  it("strips keys and marks files that need one", () => {
    expect(webLink("/pluginfile.php/1/a.png?token=abc&x=1", SITE)).toEqual({
      href: "https://uni.example/pluginfile.php/1/a.png?x=1",
      file: true,
    });
    expect(webLink("https://other.example/a?wstoken=1", SITE)).toEqual({
      href: "https://other.example/a",
      file: false,
    });
  });

  it("turns Moodle's formatted names back into text", () => {
    expect(plainName("Q&amp;A &#40;1&#x29; &unknown; ")).toBe("Q&A (1) &unknown;");
  });
});

describe("drafts", () => {
  const draft: Draft = { ...EMPTY_DRAFT, title: "T", body: "B" };

  it("say what is missing", () => {
    expect(problemOf({ ...draft, title: " " }, 1, 1, NOW)).toBe("title");
    expect(problemOf({ ...draft, title: "vector<int>" }, 1, 1, NOW)).toBe("title-markup");
    expect(problemOf({ ...draft, title: "a < b" }, 1, 1, NOW)).toBeNull();
    expect(problemOf({ ...draft, body: "" }, 1, 1, NOW)).toBe("body");
    expect(problemOf({ ...draft, kind: "message" }, 0, 1, NOW)).toBe("recipients");
    expect(problemOf({ ...draft, kind: "message" }, 1, 4097, NOW)).toBe("too-long");
    expect(problemOf({ ...draft, kind: "date" }, 0, 0, NOW)).toBe("when");
    expect(problemOf({ ...draft, kind: "date", when: "2001-01-01T10:00" }, 0, 0, NOW)).toBe("past");
    expect(problemOf({ ...draft, kind: "date", when: "2099-01-01T10:00" }, 0, 0, NOW)).toBeNull();
  });

  it("escape the subject of a message", () => {
    expect(outgoingHtml({ ...draft, kind: "message", title: "<b> & c" }, "<p>x</p>")).toBe(
      "<p><strong>&lt;b&gt; &amp; c</strong></p>\n<p>x</p>",
    );
  });

  it("take a note without its properties and never replace typed text", () => {
    expect(withoutFrontmatter("---\ntags: a\n---\nHello\n\n---\nmore")).toBe("Hello\n\n---\nmore");
    expect(withoutFrontmatter("Text\n---\nmore")).toBe("Text\n---\nmore");
    expect(appended("Typed  \n", "Note")).toBe("Typed\n\nNote");
    expect(appended(" ", "Note")).toBe("Note");
  });

  it("notice embedded vault files", () => {
    expect(embedsFiles("![[a.png]]")).toBe(true);
    expect(embedsFiles("![x](img/a.png)")).toBe(true);
    expect(embedsFiles("![x](https://e.org/a.png) [[link]]")).toBe(false);
  });
});

describe("saving a note", () => {
  it("never overwrites and reuses an identical one", async () => {
    const files = vault();
    await files.create("F/a.md", bytes("changed by me"));
    expect(await saveNote(files, "F", "a", "new")).toBe("F/a 2.md");
    expect(await saveNote(files, "F", "a", "new")).toBe("F/a 2.md");
    expect(await saveNote(files, "F", "a", "newer")).toBe("F/a 3.md");
    expect(files.files.get("F/a.md")).toBe("changed by me");
  });

  it("makes safe names", () => {
    expect(fileName('..Exam: a/b? "x" [[y]]#')).toBe("Exam a b x y");
    expect(fileName("///")).toBe("_");
  });
});

describe("what is kept on the device", () => {
  it("keeps the latest of quick changes, per account", async () => {
    const storage = file();
    const store = new NewsStore(storage);
    void store.keep("a", { draft: { ...EMPTY_DRAFT, title: "H" } });
    void store.keep("a", { seen: { 1: 1 } });
    void store.keep("b", { draft: { ...EMPTY_DRAFT, title: "other" } });
    await store.keep("a", { draft: { ...EMPTY_DRAFT, title: "Hello" } });
    const fresh = new NewsStore(storage);
    expect(await fresh.load("a")).toMatchObject({ draft: { title: "Hello" }, seen: { 1: 1 } });
    expect((await fresh.load("b")).draft.title).toBe("other");
  });

  it("does not lose a change when writing fails", async () => {
    const storage = file();
    const write = storage.write.bind(storage);
    let fail = true;
    storage.write = (text) => (fail ? Promise.reject(new Error("full")) : write(text));
    const store = new NewsStore(storage);
    await expect(store.keep("a", { draft: { ...EMPTY_DRAFT, title: "x" } })).rejects.toThrow();
    fail = false;
    await store.keep("a", { seen: { 2: 2 } });
    expect((await new NewsStore(storage).load("a")).draft.title).toBe("x");
  });

  it("sets a damaged file aside", async () => {
    const storage = file();
    storage.text = "{broken";
    expect((await new NewsStore(storage).load("a")).draft).toEqual(EMPTY_DRAFT);
    expect(storage.preserved).toEqual(["{broken"]);
  });
});
