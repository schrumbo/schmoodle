import type { MoodleClient } from "./client";
import { MoodleError } from "./errors";
import { flag, list, number, record, text } from "./parse";
import { plainName } from "../news/html";

const HTML = 1;
const NEWEST_CREATED = 3;

/** What the site offers, as far as news and sending need to know. */
export interface NewsSite {
  readonly functions: ReadonlySet<string>;
  readonly messaging: boolean;
}

export async function fetchNewsSite(client: MoodleClient): Promise<NewsSite> {
  const answer = record(await client.call("core_webservice_get_site_info"));
  const messaging = list(answer["advancedfeatures"])
    .map(record)
    .find((feature) => text(feature["name"]) === "messaging");
  return {
    functions: new Set(list(answer["functions"]).map((entry) => text(record(entry)["name"]))),
    messaging: !messaging || flag(messaging["value"]),
  };
}

/** A course's announcements forum. */
export interface NewsForum {
  readonly id: number;
  readonly courseId: number;
  readonly discussions: number;
  readonly mayPost: boolean;
}

export async function fetchNewsForums(
  client: MoodleClient,
  courseIds: readonly number[],
): Promise<NewsForum[]> {
  if (!courseIds.length) return [];
  const value = await client.call("mod_forum_get_forums_by_courses", { courseids: courseIds });
  if (!Array.isArray(value)) throw new MoodleError("not-moodle");
  return value.map(record).flatMap((forum) => {
    const id = number(forum["id"]);
    if (!id || text(forum["type"]) !== "news") return [];
    return [
      {
        id,
        courseId: number(forum["course"]),
        discussions: "numdiscussions" in forum ? number(forum["numdiscussions"]) : 1,
        mayPost: flag(forum["cancreatediscussions"]),
      },
    ];
  });
}

/** Whether the user may post to everyone in the forum, not only to a group. */
export async function mayAnnounce(client: MoodleClient, forumId: number): Promise<boolean> {
  const answer = record(
    await client.call("mod_forum_can_add_discussion", { forumid: forumId, groupid: -1 }),
  );
  return flag(answer["status"]);
}

/** The first post of one discussion. */
export interface Discussion {
  readonly id: number;
  readonly title: string;
  readonly html: string;
  readonly author: string;
  readonly authorId: number;
  readonly created: number;
  readonly modified: number;
  readonly unreadPosts: number;
  readonly attachments: readonly string[];
}

export async function fetchDiscussions(
  client: MoodleClient,
  forumId: number,
  limit: number,
): Promise<Discussion[]> {
  const answer = record(
    await client.call("mod_forum_get_forum_discussions", {
      forumid: forumId,
      sortorder: NEWEST_CREATED,
      page: 0,
      perpage: limit,
    }),
  );
  if (!Array.isArray(answer["discussions"])) throw new MoodleError("not-moodle");
  return answer["discussions"].map(record).flatMap((post) => {
    const id = number(post["discussion"]);
    if (!id) return [];
    return [
      {
        id,
        title: plainName(text(post["name"])),
        html: text(post["message"]),
        author: text(post["userfullname"]),
        authorId: number(post["userid"]),
        created: number(post["created"]),
        modified: number(post["timemodified"]),
        unreadPosts: number(post["numunread"]),
        attachments: list(post["attachments"]).map((file) => text(record(file)["filename"])),
      },
    ];
  });
}

/** Tells Moodle the discussion was read. */
export async function viewDiscussion(client: MoodleClient, discussionId: number): Promise<void> {
  await client.call("mod_forum_view_forum_discussion", { discussionid: discussionId });
}

/** Posts an announcement and returns the new discussion id. */
export async function addDiscussion(
  client: MoodleClient,
  forumId: number,
  title: string,
  html: string,
): Promise<number> {
  const answer = record(
    await client.call("mod_forum_add_discussion", {
      forumid: forumId,
      subject: title,
      message: html,
      groupid: -1,
    }),
  );
  const id = number(answer["discussionid"]);
  if (!id) throw new MoodleError("not-moodle");
  return id;
}

/** A Moodle notification. */
export interface Notice {
  readonly id: number;
  readonly title: string;
  readonly html: string;
  readonly url: string;
  readonly urlName: string;
  readonly created: number;
  readonly read: boolean;
}

const escaped = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>");

export async function fetchNotices(
  client: MoodleClient,
  userId: number,
  limit: number,
): Promise<Notice[]> {
  const answer = record(
    await client.call("message_popup_get_popup_notifications", {
      useridto: userId,
      newestfirst: true,
      limit,
      offset: 0,
    }),
  );
  if (!Array.isArray(answer["notifications"])) throw new MoodleError("not-moodle");
  return answer["notifications"].map(record).flatMap((notice) => {
    const id = number(notice["id"]);
    if (!id) return [];
    return [
      {
        id,
        title: plainName(text(notice["subject"])),
        html:
          text(notice["fullmessagehtml"]) ||
          text(notice["text"]) ||
          escaped(text(notice["fullmessage"])),
        url: text(notice["contexturl"]),
        urlName: plainName(text(notice["contexturlname"])),
        created: number(notice["timecreated"]),
        read: flag(notice["read"]),
      },
    ];
  });
}

export async function markNoticeRead(client: MoodleClient, id: number): Promise<void> {
  await client.call("core_message_mark_notification_read", { notificationid: id });
}

/** Marks every notification up to the Unix time `upTo` as read. */
export async function markAllNoticesRead(
  client: MoodleClient,
  userId: number,
  upTo: number,
): Promise<void> {
  await client.call("core_message_mark_all_notifications_as_read", {
    useridto: userId,
    timecreatedto: upTo,
  });
}

/** Someone enrolled in a course. */
export interface Participant {
  readonly id: number;
  readonly name: string;
  readonly student: boolean;
}

export async function fetchParticipants(
  client: MoodleClient,
  courseId: number,
): Promise<Participant[]> {
  const fields = { name: "userfields", value: "id,fullname,roles" };
  const ask = (options: readonly { name: string; value: string }[]) =>
    client.call("core_enrol_get_enrolled_users", { courseid: courseId, options });
  let value: unknown;
  try {
    value = await ask([fields, { name: "onlyactive", value: "1" }]);
  } catch (error) {
    if (!(error instanceof MoodleError) || error.kind !== "denied") throw error;
    value = await ask([fields]);
  }
  if (!Array.isArray(value)) throw new MoodleError("not-moodle");
  return value.map(record).flatMap((user) => {
    const id = number(user["id"]);
    if (!id) return [];
    const student = list(user["roles"]).some(
      (role) => text(record(role)["shortname"]) === "student",
    );
    return [{ id, name: text(user["fullname"]), student }];
  });
}

/** What Moodle said about a message: its id, or why it was refused. */
export interface Delivery {
  readonly messageId: number;
  readonly reason: string;
}

/**
 * Sends one personal message. One per request on purpose: Moodle 4.5 delivers a batch and then
 * throws if any of it was refused.
 */
export async function sendMessage(
  client: MoodleClient,
  userId: number,
  html: string,
): Promise<Delivery> {
  const value = await client.call("core_message_send_instant_messages", {
    messages: [{ touserid: userId, text: html, textformat: HTML }],
  });
  const result = record(list(value)[0]);
  const messageId = number(result["msgid"]);
  if (messageId > 0) return { messageId, reason: "" };
  if (messageId !== -1) throw new MoodleError("not-moodle");
  return { messageId: 0, reason: text(result["errormessage"]) };
}

/** A personal message the user sent. */
export interface SentMessage {
  readonly id: number;
  readonly to: number;
  readonly html: string;
}

export async function fetchSentMessages(
  client: MoodleClient,
  userId: number,
  limit: number,
): Promise<SentMessage[]> {
  const answer = record(
    await client.call("core_message_get_messages", {
      useridto: 0,
      useridfrom: userId,
      type: "conversations",
      read: 2,
      newestfirst: true,
      limitfrom: 0,
      limitnum: limit,
    }),
  );
  if (!Array.isArray(answer["messages"])) throw new MoodleError("not-moodle");
  return answer["messages"].map(record).map((message) => ({
    id: number(message["id"]),
    to: number(message["useridto"]),
    html: text(message["smallmessage"]),
  }));
}

/** Whether the user may put a date into the course calendar. */
export async function mayAddCourseDate(client: MoodleClient, courseId: number): Promise<boolean> {
  const answer = record(
    await client.call("core_calendar_get_allowed_event_types", { courseid: courseId }),
  );
  return list(answer["allowedeventtypes"]).includes("course");
}

/** A date for a course: Unix start time in seconds and length in seconds. */
export interface CourseDate {
  readonly courseId: number;
  readonly title: string;
  readonly html: string;
  readonly start: number;
  readonly duration: number;
}

/** Creates a course calendar event and returns its id. */
export async function addCourseDate(client: MoodleClient, date: CourseDate): Promise<number> {
  const answer = record(
    await client.call("core_calendar_create_calendar_events", {
      events: [
        {
          name: date.title,
          description: date.html,
          format: HTML,
          courseid: date.courseId,
          eventtype: "course",
          timestart: date.start,
          timeduration: date.duration,
        },
      ],
    }),
  );
  const id = number(record(list(answer["events"])[0])["id"]);
  if (id) return id;
  const warning = record(list(answer["warnings"])[0]);
  if (text(warning["warningcode"]) === "nopermissions") throw new MoodleError("denied");
  throw new MoodleError("moodle", text(warning["message"]));
}

/** A course calendar event as far as needed to recognise it. */
export interface SavedDate {
  readonly id: number;
  readonly title: string;
  readonly start: number;
}

export async function fetchCourseDates(
  client: MoodleClient,
  courseId: number,
  start: number,
): Promise<SavedDate[]> {
  const answer = record(
    await client.call("core_calendar_get_calendar_events", {
      events: { courseids: [courseId] },
      options: { userevents: false, siteevents: false, timestart: start, timeend: start + 1 },
    }),
  );
  if (!Array.isArray(answer["events"])) throw new MoodleError("not-moodle");
  return answer["events"]
    .map(record)
    .filter((event) => number(event["courseid"]) === courseId)
    .map((event) => ({
      id: number(event["id"]),
      title: plainName(text(event["name"])),
      start: number(event["timestart"]),
    }));
}
