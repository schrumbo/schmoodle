import type { Notice } from "../moodle/news";
import type { FeedData } from "./load";

const RECENT = 14 * 86_400;

/** One announcement of one course. */
export interface Announcement {
  readonly id: number;
  readonly courseId: number;
  readonly course: string;
  readonly shortName: string;
  readonly title: string;
  readonly html: string;
  readonly author: string;
  readonly own: boolean;
  readonly created: number;
  readonly modified: number;
  readonly unreadPosts: number;
  readonly attachments: readonly string[];
}

/** What was opened here: discussion id to the time it was last changed then. */
export type Seen = Readonly<Record<string, number>>;

/** A line of the news list. */
export type Item =
  | (Announcement & {
      readonly kind: "announcement";
      readonly unread: boolean;
      /** Unread notifications about this announcement, folded into it. */
      readonly notices: readonly number[];
    })
  | (Notice & { readonly kind: "notice"; readonly unread: boolean });

const DISCUSSION = /\/mod\/forum\/discuss\.php\?(?:.*&)?d=(\d+)/;

/**
 * Newest first. Moodle only tracks read announcements where the user turned that on, so
 * otherwise those of the last two weeks are new until opened here.
 */
export function buildFeed(data: FeedData, seen: Seen, now: number): Item[] {
  const listed = new Set(data.announcements.map((each) => each.id));
  const about = new Map<number, number[]>();
  const notices: Item[] = [];
  for (const notice of data.notices) {
    const id = Number(DISCUSSION.exec(notice.url)?.[1] ?? 0);
    if (!listed.has(id)) {
      notices.push({ ...notice, kind: "notice", unread: !notice.read });
    } else if (!notice.read) {
      about.set(id, [...(about.get(id) ?? []), notice.id]);
    }
  }
  const announcements = data.announcements.map((each): Item => {
    const opened = seen[each.id];
    const folded = about.get(each.id) ?? [];
    const fresh =
      each.unreadPosts > 0
        ? opened === undefined || opened < each.modified
        : opened === undefined && !each.own && now / 1000 - each.created < RECENT;
    return { ...each, kind: "announcement", unread: fresh || folded.length > 0, notices: folded };
  });
  return [...announcements, ...notices].sort((a, b) => b.created - a.created || b.id - a.id);
}
