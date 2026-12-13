import { SvelteSet } from "svelte/reactivity";
import { MoodleError } from "../../core/moodle/errors";
import {
  fetchParticipants,
  markAllNoticesRead,
  markNoticeRead,
  viewDiscussion,
  type Participant,
} from "../../core/moodle/news";
import {
  EMPTY_DRAFT,
  outgoingHtml,
  problemOf,
  startOf,
  type Draft,
  type Problem,
} from "../../core/news/draft";
import type { Item, Seen } from "../../core/news/feed";
import { moodlePages, webLink } from "../../core/news/html";
import { loadFeed, loadTargets, type FeedData, type Target } from "../../core/news/load";
import { day, fileName, saveNote } from "../../core/news/note";
import {
  deliver,
  isDone,
  moodleOutlet,
  prepare,
  unsent,
  type Job,
  type Plan,
} from "../../core/news/send";
import { NewsStore, remember } from "../../core/news/store";
import { t, tn } from "../../i18n";
import { dateTime } from "../lib/format";
import type { App } from "../state/app.svelte";
import { describe } from "../state/failure";

const NEWS = Symbol("news");
const ACTION = {
  announcement: "news.confirm.post",
  message: "news.confirm.send",
  date: "news.confirm.add",
} as const;

/** Something that arrived, to say so. */
export interface Sent {
  readonly job: Job;
  readonly link: string;
}

export class NewsState {
  draft = $state.raw<Draft>(EMPTY_DRAFT);
  job = $state.raw<Job | null>(null);
  seen = $state.raw<Seen>({});
  sent = $state.raw<Sent | null>(null);
  loaded = $state(false);
  sending = $state(false);
  /** Confirmed and on its way. */
  writing = $state(false);
  marking = $state(false);
  /** Why the last attempt to send never started. */
  error = $state("");
  unsaved = $state(false);
  /** Expanded lines of the news list. */
  readonly open = new SvelteSet<string>();
  private readonly store: NewsStore;
  private readonly owner: string;
  private loading: Promise<void> | null = null;

  constructor(private readonly app: App) {
    this.store = new NewsStore(app.host.dataFile("news.json"));
    this.owner = app.required().owner;
  }

  get feed() {
    return this.app.resource("news:feed", (client, account) => loadFeed(client, account.userId));
  }

  get targets() {
    return this.app.resource("news:targets", (client, account) =>
      loadTargets(client, account.userId),
    );
  }

  /** Everyone in the course except the user. */
  people(courseId: number) {
    return this.app.resource(`news:people:${courseId}`, async (client, account) =>
      (await fetchParticipants(client, courseId)).filter((each) => each.id !== account.userId),
    );
  }

  load(): Promise<void> {
    this.loading ??= this.store.load(this.owner).then(
      (kept) => {
        this.draft = kept.draft;
        this.job = kept.job;
        this.seen = kept.seen;
        this.loaded = true;
      },
      (error: unknown) => {
        this.loading = null;
        this.error = describe(error, this.app.report);
      },
    );
    return this.loading;
  }

  edit(change: Partial<Draft>): void {
    this.sent = null;
    this.error = "";
    this.draft = { ...this.draft, ...change };
    void this.keep({ draft: this.draft });
  }

  async discard(): Promise<void> {
    const confirmed = await this.app.host.confirm({
      title: t("news.discardTitle"),
      lines: [t("news.discardLine")],
      confirm: t("news.discard"),
      destructive: true,
    });
    if (confirmed) this.clearDraft();
  }

  async markRead(item: Item): Promise<void> {
    if (item.kind === "announcement") {
      this.see([item]);
      if (!item.unreadPosts && !item.notices.length) return;
    } else if (!item.unread) return;
    await this.tellRead([item]).catch((error: unknown) => this.expired(error));
  }

  async markAllRead(items: readonly Item[]): Promise<void> {
    if (this.marking) return;
    this.marking = true;
    const unread = items.filter((item) => item.unread);
    this.see(unread.filter((item) => item.kind === "announcement"));
    const upTo = Math.max(0, ...(this.feed.value?.notices.map((notice) => notice.created) ?? []));
    try {
      await this.tellRead(unread, upTo);
    } catch (error) {
      if (!(await this.expired(error))) {
        this.app.host.notice(t("news.markFailed", { reason: describe(error, this.app.report) }));
      }
    } finally {
      this.marking = false;
    }
  }

  async save(item: Item, markdown: string): Promise<void> {
    const course = item.kind === "announcement" ? item.shortName : "";
    const folder = [this.app.settings.folder, course && fileName(course), t("news.folder")]
      .filter(Boolean)
      .join("/");
    const by = item.kind === "announcement" ? [item.course, item.author] : [];
    const head = [...by, dateTime(item.created)].filter(Boolean).join(" · ");
    const content = `${head}\n\n${markdown.trim()}\n\n[${t("openInMoodle")}](${this.linkOf(item)})\n`;
    try {
      const path = await saveNote(
        this.app.host.vault,
        folder,
        fileName(`${day(item.created)} ${item.title}`),
        content,
      );
      this.app.host.notice(t("news.saved", { path }));
      await this.app.host.open(path);
    } catch (error) {
      this.app.report(error);
      this.app.host.notice(t("news.saveFailed"));
    }
  }

  get site(): string {
    return this.app.current()?.client.site.address ?? "";
  }

  /** The Moodle page of a line of the news list. */
  linkOf(item: Item): string {
    const pages = moodlePages(this.site);
    if (item.kind === "announcement") return pages.discussion(item.id);
    return webLink(item.url, this.site)?.href ?? pages.notifications();
  }

  /** Why the draft cannot go to `target` yet. */
  problem(draft: Draft, people: readonly Participant[], html: string) {
    const bytes = new TextEncoder().encode(outgoingHtml(draft, html)).length;
    const found: Problem | null = problemOf(
      draft,
      recipientsOf(draft, people).length,
      bytes,
      Date.now(),
    );
    return { problem: found, bytes };
  }

  /** Asks, sends once and keeps everything until Moodle shows it. */
  async send(target: Target, draft: Draft): Promise<void> {
    if (this.sending || this.job) return;
    this.sending = true;
    this.error = "";
    try {
      const plan = await this.planFor(target, draft);
      if (!plan) return;
      this.writing = true;
      const { client, account } = this.app.required();
      const outlet = moodleOutlet(client, account.userId);
      const job = await prepare(outlet, plan);
      await this.run(job);
    } catch (error) {
      if (!(await this.expired(error))) this.error = describe(error, this.app.report);
    } finally {
      this.sending = false;
      this.writing = false;
    }
  }

  /** Looks what arrived and sends the rest. */
  async retry(): Promise<void> {
    const job = this.job;
    if (this.sending || !job) return;
    this.sending = true;
    this.error = "";
    try {
      const writes = job.kind === "message" ? unsent(job).length > 0 : !job.createdId;
      if (writes) {
        const count = unsent(job).length;
        const confirmed = await this.app.host.confirm({
          title: t("news.job.retryTitle"),
          lines: [
            t("news.confirm.course", { course: job.courseName }),
            t("news.confirm.title", { title: job.title }),
            ...(job.kind === "message"
              ? [t("news.confirm.messageAudience", { people: tn("news.people", count) })]
              : job.kind === "date"
                ? [t("news.confirm.when", { when: dateTime(job.start) }), t("news.confirm.dateAll")]
                : [t("news.confirm.announcementAll")]),
            t("news.confirm.retry"),
          ],
          confirm: t(ACTION[job.kind]),
        });
        if (!confirmed) return;
      }
      this.writing = true;
      await this.run(job);
    } catch (error) {
      if (!(await this.expired(error))) this.error = describe(error, this.app.report);
    } finally {
      this.sending = false;
      this.writing = false;
    }
  }

  /** Gives up on the unfinished send; the draft stays, aimed only at whoever is missing. */
  async backToDraft(): Promise<void> {
    const job = this.job;
    if (this.sending || !job) return;
    const maybeThere =
      job.kind === "message"
        ? job.attempted && job.recipients.some((each) => !each.confirmed && !each.reason)
        : job.attempted &&
          (job.createdId > 0 ||
            job.trouble?.kind === "offline" ||
            job.trouble?.kind === "not-moodle");
    if (maybeThere) {
      const confirmed = await this.app.host.confirm({
        title: t("news.job.backTitle"),
        lines: [t("news.job.backLine", { title: job.title, course: job.courseName })],
        confirm: t("news.job.backConfirm"),
      });
      if (!confirmed || this.job !== job) return;
    }
    this.job = null;
    if (job.kind === "message" && job.recipients.some((each) => each.messageId)) {
      this.draft = { ...this.draft, audience: "pick", picked: unsent(job).map((each) => each.id) };
    }
    await this.keep({ job: null, draft: this.draft });
  }

  private async planFor(target: Target, draft: Draft): Promise<Plan | null> {
    const markdown = draft.body.trim();
    const html = markdown ? await this.app.host.markdownToHtml(markdown, draft.sourcePath) : "";
    const people = this.people(target.courseId);
    await people.refresh();
    if (!this.app.account) return null;
    const known = people.error ? null : people.value;
    if (draft.kind === "message" && !known) {
      this.error = `${t("news.peopleFailed")} ${people.error}`;
      return null;
    }
    const base = {
      courseId: target.courseId,
      courseName: target.name,
      title: draft.title.trim(),
      html: outgoingHtml(draft, html),
    };
    const recipients = recipientsOf(draft, known ?? []);
    if (this.problem(draft, known ?? [], html).problem) return null;
    const audience = known && tn("news.people", known.length);
    const lines = [
      t("news.confirm.course", { course: target.name }),
      t("news.confirm.title", { title: base.title }),
    ];
    if (draft.kind === "announcement") {
      lines.push(
        audience
          ? t("news.confirm.announcementAudience", { people: audience })
          : t("news.confirm.announcementAll"),
      );
    } else if (draft.kind === "date") {
      lines.push(
        t("news.confirm.when", { when: dateTime(startOf(draft.when)) }),
        audience ? t("news.confirm.dateAudience", { people: audience }) : t("news.confirm.dateAll"),
      );
    } else {
      lines.push(
        t("news.confirm.messageAudience", { people: tn("news.people", recipients.length) }),
      );
    }
    const confirmed = await this.app.host.confirm({
      title: t(`news.confirm.${draft.kind}`),
      lines,
      confirm: t(ACTION[draft.kind]),
    });
    if (!confirmed) return null;
    switch (draft.kind) {
      case "announcement":
        return { ...base, kind: "announcement", forumId: target.forumId };
      case "date":
        return { ...base, kind: "date", start: startOf(draft.when), duration: draft.minutes * 60 };
      case "message":
        return { ...base, kind: "message", recipients };
    }
  }

  private async run(start: Job): Promise<void> {
    const { client, account } = this.app.required();
    const job = await deliver(moodleOutlet(client, account.userId), start, async (next) => {
      await this.store.keep(this.owner, { job: next });
      this.job = next;
    });
    if (job.trouble?.kind === "key-invalid") {
      await this.app.expire();
      return;
    }
    if (!isDone(job)) return;
    this.job = null;
    const pages = moodlePages(client.site.address);
    const link =
      job.kind === "announcement"
        ? pages.discussion(job.createdId)
        : job.kind === "date"
          ? pages.calendar(job.courseId)
          : pages.messages();
    if (this.draft.title.trim() === job.title && this.draft.courseId === job.courseId) {
      this.draft = { ...EMPTY_DRAFT, courseId: job.courseId, kind: job.kind };
    }
    this.sent = { job, link };
    await this.keep({ job: null, draft: this.draft });
    if (job.kind === "announcement") void this.feed.refresh();
  }

  private clearDraft(): void {
    const { courseId, kind } = this.draft;
    this.edit({ ...EMPTY_DRAFT, courseId, kind });
  }

  private async keep(change: { draft?: Draft; job?: Job | null; seen?: Seen }): Promise<void> {
    try {
      await this.store.keep(this.owner, change);
      this.unsaved = false;
    } catch (error) {
      this.app.report(error);
      this.unsaved = true;
    }
  }

  private see(items: readonly Item[]): void {
    if (!items.length) return;
    this.seen = remember(
      this.seen,
      Object.fromEntries(
        items.flatMap((item) => (item.kind === "announcement" ? [[item.id, item.modified]] : [])),
      ),
    );
    void this.keep({ seen: this.seen });
  }

  /** Marks `items` read in Moodle where it keeps that, then in what is shown. */
  private async tellRead(items: readonly Item[], upTo = 0): Promise<void> {
    const { client, account } = this.app.required();
    const discussions = items.flatMap((item) =>
      item.kind === "announcement" && item.unreadPosts ? [item.id] : [],
    );
    const notices = items.flatMap((item) =>
      item.kind === "announcement" ? item.notices : [item.id],
    );
    for (const id of discussions) await viewDiscussion(client, id);
    if (upTo && notices.length) await markAllNoticesRead(client, account.userId, upTo);
    else for (const id of notices) await markNoticeRead(client, id);
    if (!discussions.length && !notices.length) return;
    await this.feed.change((data: FeedData) => ({
      ...data,
      announcements: data.announcements.map((each) =>
        discussions.includes(each.id) ? { ...each, unreadPosts: 0 } : each,
      ),
      notices: data.notices.map((each) =>
        notices.includes(each.id) || (upTo && each.created <= upTo)
          ? { ...each, read: true }
          : each,
      ),
    }));
  }

  private async expired(error: unknown): Promise<boolean> {
    if (!(error instanceof MoodleError) || error.kind !== "key-invalid") return false;
    await this.app.expire();
    return true;
  }
}

/** Who a message draft goes to. */
export function recipientsOf(draft: Draft, people: readonly Participant[]): Participant[] {
  if (draft.kind !== "message") return [];
  if (draft.audience === "students") return people.filter((each) => each.student);
  if (draft.audience === "pick") return people.filter((each) => draft.picked.includes(each.id));
  return [...people];
}

export const newsState = (app: App): NewsState => app.feature(NEWS, () => new NewsState(app));
