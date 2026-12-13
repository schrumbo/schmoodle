import type { MoodleClient } from "../moodle/client";
import { fetchCourses, type Course } from "../moodle/courses";
import { MoodleError } from "../moodle/errors";
import {
  fetchDiscussions,
  fetchNewsForums,
  fetchNewsSite,
  fetchNotices,
  mayAddCourseDate,
  mayAnnounce,
  type NewsSite,
  type Notice,
} from "../moodle/news";
import { KINDS, type Kind } from "./draft";
import type { Announcement } from "./feed";
import { pooled } from "./pool";

const PER_FORUM = 15;
const NOTICES = 50;

/** Everything the news page shows. */
export interface FeedData {
  readonly announcements: readonly Announcement[];
  readonly notices: readonly Notice[];
  /** Courses whose announcements could not be loaded. */
  readonly failed: readonly string[];
  /** What this site does not let apps read. */
  readonly unavailable: readonly ("announcements" | "notices")[];
}

const shown = async (client: MoodleClient, userId: number): Promise<Course[]> =>
  (await fetchCourses(client, userId)).filter((course) => !course.hidden);

const unoffered = (error: unknown): boolean =>
  error instanceof MoodleError && error.kind === "unavailable";

/** Errors that hit one course only; anything else fails the whole load and keeps what is shown. */
const local = (error: unknown): boolean =>
  error instanceof MoodleError && ["denied", "gone", "moodle"].includes(error.kind);

async function announcementsFor(
  client: MoodleClient,
  userId: number,
): Promise<Pick<FeedData, "announcements" | "failed">> {
  const courses = await shown(client, userId);
  const forums = await fetchNewsForums(
    client,
    courses.map((course) => course.id),
  );
  const failed: string[] = [];
  const found = await pooled(
    forums.filter((forum) => forum.discussions > 0),
    async (forum): Promise<Announcement[]> => {
      const course = courses.find((each) => each.id === forum.courseId);
      try {
        const discussions = await fetchDiscussions(client, forum.id, PER_FORUM);
        return discussions.map(({ authorId, ...discussion }) => ({
          ...discussion,
          courseId: forum.courseId,
          course: course?.name ?? "",
          shortName: course?.shortName ?? "",
          own: authorId === userId,
        }));
      } catch (error) {
        if (!local(error)) throw error;
        failed.push(course?.name ?? "");
        return [];
      }
    },
  );
  return { announcements: found.flat(), failed };
}

export async function loadFeed(client: MoodleClient, userId: number): Promise<FeedData> {
  const site = await fetchNewsSite(client);
  const unavailable: ("announcements" | "notices")[] = [];
  const forums =
    site.functions.has("mod_forum_get_forums_by_courses") &&
    site.functions.has("mod_forum_get_forum_discussions");
  const popups = site.functions.has("message_popup_get_popup_notifications");
  if (!forums) unavailable.push("announcements");
  if (!popups) unavailable.push("notices");
  const [news, notices] = await Promise.all([
    forums ? announcementsFor(client, userId) : { announcements: [], failed: [] },
    popups ? fetchNotices(client, userId, NOTICES) : [],
  ]);
  return { ...news, notices, unavailable };
}

/** A course and what the user may send into it. */
export interface Target {
  readonly courseId: number;
  readonly name: string;
  readonly shortName: string;
  /** The announcements forum the user may post to, or 0. */
  readonly forumId: number;
  readonly message: boolean;
  readonly date: boolean;
}

async function announcingIn(
  client: MoodleClient,
  site: NewsSite,
  courses: readonly Course[],
): Promise<{ courseId: number; forumId: number }[]> {
  if (!site.functions.has("mod_forum_add_discussion")) return [];
  const forums = await fetchNewsForums(
    client,
    courses.map((course) => course.id),
  );
  const allowed = await pooled(
    forums.filter((forum) => forum.mayPost),
    async (forum) =>
      (await mayAnnounce(client, forum.id))
        ? [{ courseId: forum.courseId, forumId: forum.id }]
        : [],
  );
  return allowed.flat();
}

/** What the user can send, and what this site does not let apps send at all. */
export interface Targets {
  readonly targets: readonly Target[];
  readonly unavailable: readonly Kind[];
}

/**
 * Courses the user teaches and what Moodle lets them send there. Messaging is offered where
 * they may announce or set dates, since Moodle tells apps nothing narrower.
 */
export async function loadTargets(client: MoodleClient, userId: number): Promise<Targets> {
  const [site, courses] = await Promise.all([fetchNewsSite(client), shown(client, userId)]);
  const announcing = await announcingIn(client, site, courses);
  const can: Record<Kind, boolean> = {
    announcement: site.functions.has("mod_forum_add_discussion"),
    message: site.messaging && site.functions.has("core_message_send_instant_messages"),
    date: site.functions.has("core_calendar_create_calendar_events"),
  };
  const targets = await pooled(courses, async (course) => {
    let dates = false;
    try {
      dates = await mayAddCourseDate(client, course.id);
    } catch (error) {
      if (!local(error) && !unoffered(error)) throw error;
    }
    const forumId = announcing.find((each) => each.courseId === course.id)?.forumId ?? 0;
    return {
      courseId: course.id,
      name: course.name,
      shortName: course.shortName,
      forumId,
      date: can.date && dates,
      message: can.message && (dates || forumId > 0),
    };
  });
  return {
    targets: targets.filter((target) => target.forumId || target.message || target.date),
    unavailable: KINDS.filter((kind) => !can[kind]),
  };
}
