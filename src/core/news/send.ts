import type { MoodleClient } from "../moodle/client";
import { MoodleError, type MoodleErrorKind } from "../moodle/errors";
import {
  addCourseDate,
  addDiscussion,
  fetchCourseDates,
  fetchDiscussions,
  fetchSentMessages,
  sendMessage,
  type CourseDate,
  type Delivery,
  type SentMessage,
} from "../moodle/news";
import { pooled } from "./pool";

const AT_ONCE = 4;
const HISTORY = 200;
const RECENT_POSTS = 50;

/** What sending needs from Moodle. */
export interface Outlet {
  /** The user's own announcements among the newest of a forum. */
  posts(forumId: number): Promise<{ id: number; title: string }[]>;
  post(forumId: number, title: string, html: string): Promise<number>;
  dates(courseId: number, start: number): Promise<{ id: number; title: string; start: number }[]>;
  schedule(date: CourseDate): Promise<number>;
  sent(limit: number): Promise<SentMessage[]>;
  message(userId: number, html: string): Promise<Delivery>;
}

export function moodleOutlet(client: MoodleClient, userId: number): Outlet {
  return {
    posts: async (forumId) =>
      (await fetchDiscussions(client, forumId, RECENT_POSTS)).filter(
        (post) => post.authorId === userId,
      ),
    post: (forumId, title, html) => addDiscussion(client, forumId, title, html),
    dates: (courseId, start) => fetchCourseDates(client, courseId, start),
    schedule: (date) => addCourseDate(client, date),
    sent: (limit) => fetchSentMessages(client, userId, limit),
    message: (userId, html) => sendMessage(client, userId, html),
  };
}

/** One person a message is for. */
export interface Recipient {
  readonly id: number;
  readonly name: string;
  /** Moodle's id of the message once it accepted it, else 0. */
  readonly messageId: number;
  /** Read back from Moodle. */
  readonly confirmed: boolean;
  readonly reason: string;
}

/** Why the last attempt stopped. */
export interface Trouble {
  readonly kind: MoodleErrorKind | "unexpected";
  readonly detail: string;
}

interface Base {
  readonly courseId: number;
  readonly courseName: string;
  readonly title: string;
  /** Exactly what Moodle receives. */
  readonly html: string;
  /** Whether a write was started, so Moodle may already have it. */
  readonly attempted: boolean;
  readonly trouble: Trouble | null;
}

interface Single extends Base {
  /** Matching entries that existed before the first write. */
  readonly known: readonly number[];
  /** Moodle's id once it accepted the write, else 0. */
  readonly createdId: number;
  readonly confirmed: boolean;
}

/** Something on its way to Moodle, saved before every write so a retry never sends twice. */
export type Job =
  | (Single & { readonly kind: "announcement"; readonly forumId: number })
  | (Single & { readonly kind: "date"; readonly start: number; readonly duration: number })
  | (Base & {
      readonly kind: "message";
      /** The newest message sent before this one. */
      readonly after: number;
      readonly recipients: readonly Recipient[];
    });

/** What the user confirmed, before anything is read from Moodle. */
export type Plan = {
  readonly courseId: number;
  readonly courseName: string;
  readonly title: string;
  readonly html: string;
} & (
  | { readonly kind: "announcement"; readonly forumId: number }
  | { readonly kind: "date"; readonly start: number; readonly duration: number }
  | {
      readonly kind: "message";
      readonly recipients: readonly { readonly id: number; readonly name: string }[];
    }
);

export const isDone = (job: Job): boolean =>
  job.kind === "message" ? job.recipients.every((each) => each.confirmed) : job.confirmed;

/** Recipients a retry would write to. */
export const unsent = (job: Job): readonly Recipient[] =>
  job.kind === "message" ? job.recipients.filter((each) => !each.confirmed && !each.messageId) : [];

function trouble(error: unknown): Trouble {
  if (error instanceof MoodleError) return { kind: error.kind, detail: error.detail };
  return { kind: "unexpected", detail: "" };
}

const same = (a: string, b: string): boolean =>
  a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

async function matches(outlet: Outlet, job: Extract<Job, Single>): Promise<number[]> {
  if (job.kind === "announcement") {
    const posts = await outlet.posts(job.forumId);
    return posts
      .filter((post) => post.id === job.createdId || same(post.title, job.title))
      .map((post) => post.id);
  }
  const dates = await outlet.dates(job.courseId, job.start);
  return dates
    .filter(
      (date) =>
        date.id === job.createdId || (date.start === job.start && same(date.title, job.title)),
    )
    .map((date) => date.id);
}

/** A job for `plan`, after noting what Moodle holds already. Writes nothing. */
export async function prepare(outlet: Outlet, plan: Plan): Promise<Job> {
  const base = {
    courseId: plan.courseId,
    courseName: plan.courseName,
    title: plan.title,
    html: plan.html,
    attempted: false,
    trouble: null,
  };
  if (plan.kind === "message") {
    const sent = await outlet.sent(HISTORY);
    return {
      ...base,
      kind: "message",
      after: sent.reduce((highest, message) => Math.max(highest, message.id), 0),
      recipients: plan.recipients.map(({ id, name }) => ({
        id,
        name,
        messageId: 0,
        confirmed: false,
        reason: "",
      })),
    };
  }
  const single = { ...base, known: [], createdId: 0, confirmed: false };
  const job: Job =
    plan.kind === "announcement"
      ? { ...single, kind: "announcement", forumId: plan.forumId }
      : { ...single, kind: "date", start: plan.start, duration: plan.duration };
  return { ...job, known: await matches(outlet, job) };
}

async function deliverSingle(
  outlet: Outlet,
  start: Extract<Job, Single>,
  save: (job: Job) => Promise<void>,
): Promise<Job> {
  let job = { ...start, trouble: null as Trouble | null };
  const confirm = async () => {
    const found = (await matches(outlet, job)).find((id) =>
      job.createdId ? id === job.createdId : !job.known.includes(id),
    );
    if (found) job = { ...job, createdId: found, confirmed: true, trouble: null };
  };
  const check = async () => {
    try {
      await confirm();
      return true;
    } catch (error) {
      job = { ...job, trouble: job.trouble ?? trouble(error) };
      return false;
    }
  };

  if (job.attempted) {
    const read = await check();
    if (!read || job.confirmed || job.createdId) {
      await save(job);
      return job;
    }
  }
  job = { ...job, attempted: true };
  await save(job);
  try {
    const createdId =
      job.kind === "announcement"
        ? await outlet.post(job.forumId, job.title, job.html)
        : await outlet.schedule(job);
    job = { ...job, createdId };
    await save(job);
  } catch (error) {
    job = { ...job, trouble: trouble(error) };
  }
  await check();
  await save(job);
  return job;
}

async function deliverMessages(
  outlet: Outlet,
  start: Extract<Job, { kind: "message" }>,
  save: (job: Job) => Promise<void>,
): Promise<Job> {
  let job = { ...start, trouble: null as Trouble | null };
  const update = (change: (each: Recipient) => Recipient) => {
    job = { ...job, recipients: job.recipients.map(change) };
  };
  const reconcile = async (): Promise<boolean> => {
    try {
      const sent = await outlet.sent(job.recipients.length + HISTORY);
      const fresh = sent.filter((message) => message.id > job.after);
      update((each) => {
        const hit = fresh.find(
          (message) =>
            message.to === each.id &&
            (each.messageId ? message.id === each.messageId : message.html === job.html),
        );
        return hit ? { ...each, messageId: hit.id, confirmed: true, reason: "" } : each;
      });
      return true;
    } catch (error) {
      job = { ...job, trouble: job.trouble ?? trouble(error) };
      return false;
    }
  };

  if (job.attempted && !(await reconcile())) {
    await save(job);
    return job;
  }
  let stopped = false;
  await pooled(
    unsent(job),
    async ({ id }) => {
      if (stopped) return;
      job = { ...job, attempted: true };
      try {
        await save(job);
        const result = await outlet.message(id, job.html);
        update((each) => (each.id === id ? { ...each, ...result } : each));
      } catch (error) {
        stopped = true;
        job = { ...job, trouble: trouble(error) };
        return;
      }
      await save(job);
    },
    AT_ONCE,
  );
  if (job.attempted) await reconcile();
  await save(job);
  return job;
}

/**
 * Sends what has not arrived yet and reads it back. What Moodle may already have is looked for
 * first and never written again while Moodle cannot be asked. Rejects only if saving fails.
 */
export function deliver(outlet: Outlet, job: Job, save: (job: Job) => Promise<void>): Promise<Job> {
  return job.kind === "message"
    ? deliverMessages(outlet, job, save)
    : deliverSingle(outlet, job, save);
}
