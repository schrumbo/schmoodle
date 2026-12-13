import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { fetchCourses } from "../../src/core/moodle/courses";
import {
  fetchCourseDates,
  fetchDiscussions,
  fetchNewsForums,
  fetchNewsSite,
  fetchNotices,
  fetchParticipants,
  fetchSentMessages,
  markAllNoticesRead,
  markNoticeRead,
  mayAnnounce,
  viewDiscussion,
} from "../../src/core/moodle/news";
import { loadFeed, loadTargets } from "../../src/core/news/load";
import { deliver, isDone, moodleOutlet, prepare, unsent } from "../../src/core/news/send";
import type { Job, Plan } from "../../src/core/news/send";
import { signIn } from "./moodle";

type Session = Awaited<ReturnType<typeof signIn>>;

const stamp = `NEWSTEST ${Date.now()}`;
const HTML = "<p>Grüße &amp; <strong>Umlaute</strong> äöü</p>\n<ul>\n<li>a &lt; b</li>\n</ul>";
const none = () => Promise.resolve();

let teacher: Session;
let student: Session;
let courseId: number;

beforeAll(async () => {
  execFileSync("sh", ["dev/moodle/moodle.sh", "seed", "dev/moodle/seed.d/news.php"]);
  teacher = await signIn("teacher");
  student = await signIn("student1");
  const courses = await fetchCourses(teacher.client, teacher.userId);
  courseId = courses.find((course) => course.shortName === "ALG1")?.id ?? 0;
});

async function send(plan: Plan): Promise<Job> {
  const outlet = moodleOutlet(teacher.client, teacher.userId);
  return deliver(outlet, await prepare(outlet, plan), none);
}

const target = { courseId: 0, courseName: "ALG1", title: stamp, html: HTML };

describe("local Moodle: news", () => {
  it("says what it offers", async () => {
    const site = await fetchNewsSite(teacher.client);
    expect(site.messaging).toBe(true);
    expect(site.functions).toContain("message_popup_get_popup_notifications");
    expect(site.functions).toContain("mod_forum_get_forum_discussions");
  });

  it("offers the teacher all three kinds in ALG1 and students none", async () => {
    const { targets: mine, unavailable } = await loadTargets(teacher.client, teacher.userId);
    expect(unavailable).toEqual([]);
    const alg = mine.find((each) => each.courseId === courseId);
    expect(alg).toMatchObject({ message: true, date: true });
    expect(alg?.forumId).toBeGreaterThan(0);
    await expect(loadTargets(student.client, student.userId)).resolves.toMatchObject({
      targets: [],
    });
    const [forum] = await fetchNewsForums(student.client, [courseId]);
    expect(forum?.mayPost).toBe(false);
    await expect(mayAnnounce(student.client, forum?.id ?? 0)).resolves.toBe(false);
  });

  it("shows a student announcements and notifications", async () => {
    const feed = await loadFeed(student.client, student.userId);
    expect(feed.failed).toEqual([]);
    const exam = feed.announcements.find((each) => each.title === "Klausurtermin steht");
    expect(exam).toMatchObject({ author: "Toni Beispiel", own: false, shortName: "ALG1" });
    expect(exam?.html).toContain("Freitag");
    const graded = feed.notices.find((each) => each.title === "Blatt 1 wurde bewertet");
    expect(graded).toMatchObject({ read: false, urlName: "Zu den Aufgaben" });
    expect(graded?.html).toContain("Bewertung");
    expect(graded?.created).toBeGreaterThan(0);
    if (exam) await viewDiscussion(student.client, exam.id);
  });

  it("marks one and then all notifications read", async () => {
    const before = await fetchNotices(student.client, student.userId, 50);
    const unread = before.filter((each) => !each.read);
    expect(unread.length).toBeGreaterThan(1);
    await markNoticeRead(student.client, unread[0]?.id ?? 0);
    const after = await fetchNotices(student.client, student.userId, 50);
    expect(after.find((each) => each.id === unread[0]?.id)?.read).toBe(true);
    const upTo = Math.max(...after.map((each) => each.created));
    await markAllNoticesRead(student.client, student.userId, upTo);
    const all = await fetchNotices(student.client, student.userId, 50);
    expect(all.every((each) => each.read)).toBe(true);
  });

  it("lists participants with their role", async () => {
    const people = await fetchParticipants(teacher.client, courseId);
    expect(people.find((each) => each.name === "Mika Muster")?.student).toBe(true);
    expect(people.find((each) => each.id === teacher.userId)?.student).toBe(false);
  });

  it("posts an announcement once and reads it back", async () => {
    const [forum] = await fetchNewsForums(teacher.client, [courseId]);
    const forumId = forum?.id ?? 0;
    const job = await send({ ...target, courseId, kind: "announcement", forumId });
    expect(job.trouble).toBeNull();
    expect(isDone(job)).toBe(true);
    const outlet = moodleOutlet(teacher.client, teacher.userId);
    const lost = { ...job, confirmed: false, createdId: 0 } as Job;
    expect(isDone(await deliver(outlet, lost, none))).toBe(true);
    const posts = await fetchDiscussions(teacher.client, forumId, 50);
    const mine = posts.filter((post) => post.title === stamp);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.html).toContain("Umlaute");
    const seen = await fetchDiscussions(student.client, forumId, 50);
    expect(seen.some((post) => post.title === stamp)).toBe(true);
    await teacher.client.call("mod_forum_delete_post", {
      postid: await firstPost(mine[0]?.id ?? 0),
    });
  });

  it("sends messages, recognises them again and names who got none", async () => {
    const people = await fetchParticipants(teacher.client, courseId);
    const recipients = [...people.filter((each) => each.student), { id: 999_999, name: "Ghost" }];
    const job = await send({ ...target, courseId, kind: "message", recipients });
    expect(job.trouble).toBeNull();
    expect(unsent(job)).toMatchObject([{ id: 999_999 }]);
    expect(unsent(job)[0]?.reason).not.toBe("");
    const delivered = job.kind === "message" ? job.recipients.filter((each) => each.confirmed) : [];
    expect(delivered).toHaveLength(recipients.length - 1);

    const sent = await fetchSentMessages(teacher.client, teacher.userId, 100);
    const after = job.kind === "message" ? job.after : 0;
    const fresh = sent.filter((each) => each.id > after);
    expect(fresh.map((each) => each.html)).toEqual(delivered.map(() => HTML));

    if (job.kind !== "message") return;
    const forgotten: Job = {
      ...job,
      recipients: job.recipients.map((each) => ({ ...each, confirmed: false, messageId: 0 })),
    };
    const outlet = moodleOutlet(teacher.client, teacher.userId);
    await deliver(outlet, forgotten, none);
    const again = await fetchSentMessages(teacher.client, teacher.userId, 100);
    expect(again.filter((each) => each.id > job.after)).toHaveLength(delivered.length);
  });

  it("adds a course date once and reads it back", async () => {
    const start = Math.floor(Date.now() / 60_000) * 60 + 7 * 86_400;
    const job = await send({ ...target, courseId, kind: "date", start, duration: 5400 });
    expect(job.trouble).toBeNull();
    expect(isDone(job)).toBe(true);
    const outlet = moodleOutlet(teacher.client, teacher.userId);
    const lost = { ...job, confirmed: false, createdId: 0 } as Job;
    expect(isDone(await deliver(outlet, lost, none))).toBe(true);
    const dates = await fetchCourseDates(student.client, courseId, start);
    const mine = dates.filter((each) => each.title === stamp);
    expect(mine).toHaveLength(1);
    await teacher.client.call("core_calendar_delete_calendar_events", {
      events: [{ eventid: mine[0]?.id ?? 0, repeat: false }],
    });
  });
});

async function firstPost(discussionId: number): Promise<number> {
  const answer = (await teacher.client.call("mod_forum_get_discussion_posts", {
    discussionid: discussionId,
  })) as { posts: { id: number; parentid: number | null }[] };
  return answer.posts.find((post) => !post.parentid)?.id ?? 0;
}
