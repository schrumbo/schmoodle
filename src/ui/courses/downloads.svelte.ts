import { courseItems, downloadRoot, type CourseItem } from "../../core/files/course";
import { isPending, type Library, type Stored } from "../../core/files/library";
import { NO_FILES, type AccountFiles } from "../../core/files/manifest";
import { drain } from "../../core/files/pool";
import { fetchContents, type Section } from "../../core/moodle/contents";
import { fetchCourses, type Course } from "../../core/moodle/courses";
import { MoodleError } from "../../core/moodle/errors";
import { accountKey } from "../../core/session";
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import { t } from "../../i18n";
import type { App } from "../state/app.svelte";
import { describe } from "../state/failure";
import { libraryOf } from "./library";

/** Files above this size are only fetched when asked for by name. */
export const LARGE_BYTES = 100_000_000;
const PARALLEL = 3;

/** One download run of a course. */
export interface Job {
  readonly total: number;
  readonly done: number;
  readonly failed: readonly CourseItem[];
  readonly running: boolean;
  readonly stopped: boolean;
}

interface Queue {
  items: CourseItem[];
  readonly keys: Set<string>;
  stopped: boolean;
}

interface Transfer {
  readonly wanted: (() => boolean)[];
  readonly result: Promise<Stored | null>;
}

class Incomplete extends Error {}

/** Downloads in flight and what the manifest says, shared by all views. */
export class CourseFiles {
  snapshot = $state.raw<AccountFiles>(NO_FILES);
  ready = $state(false);
  /** Grows with every change of the manifest. */
  version = $state(0);
  jobs = $state.raw<Readonly<Record<number, Job>>>({});
  readonly queued = new SvelteSet<string>();
  readonly busy = new SvelteSet<string>();
  errors = $state.raw<Readonly<Record<string, string>>>({});
  readonly library: Library;
  /** The course to return the keyboard to. */
  lastCourse = 0;
  private readonly queues = new SvelteMap<number, Queue>();
  private readonly transfers = new SvelteMap<string, Transfer>();

  constructor(private readonly app: App) {
    this.library = libraryOf(app);
    const unsubscribe = this.library.subscribe(() => void this.reload());
    app.onSignOut(() => {
      unsubscribe();
      for (const courseId of [...this.queues.keys()]) this.stop(courseId);
    });
    void this.reload();
  }

  /** Fetches the current version of `item` into the vault; null when no longer wanted. */
  fetch(item: CourseItem, wanted: () => boolean = () => true): Promise<Stored | null> {
    const running = this.transfers.get(item.key);
    if (running) {
      running.wanted.push(wanted);
      return running.result;
    }
    const all = [wanted];
    const result = this.transfer(item, () => all.some((want) => want())).finally(() => {
      this.transfers.delete(item.key);
      this.busy.delete(item.key);
    });
    this.transfers.set(item.key, { wanted: all, result });
    this.busy.add(item.key);
    return result;
  }

  /** Adds `items` to the run of the course, starting one if none is going. */
  download(courseId: number, items: readonly CourseItem[]): Promise<void> {
    const open = this.queues.get(courseId);
    const queue = open ?? { items: [], keys: new SvelteSet<string>(), stopped: false };
    const fresh = items.filter((item) => !queue.keys.has(item.key));
    if (!fresh.length) return Promise.resolve();
    for (const item of fresh) {
      queue.keys.add(item.key);
      this.queued.add(item.key);
    }
    queue.items.push(...fresh);
    const job = open ? this.jobs[courseId] : undefined;
    this.put(courseId, {
      total: (job?.total ?? 0) + fresh.length,
      done: job?.done ?? 0,
      failed: job?.failed ?? [],
      running: true,
      stopped: false,
    });
    if (open) return Promise.resolve();
    this.queues.set(courseId, queue);
    return this.run(courseId, queue);
  }

  stop(courseId: number): void {
    const queue = this.queues.get(courseId);
    if (!queue) return;
    queue.stopped = true;
    queue.items = [];
    this.queues.delete(courseId);
    for (const key of queue.keys) this.queued.delete(key);
    this.patch(courseId, (job) => ({ ...job, running: false, stopped: true }));
  }

  retry(courseId: number): Promise<void> {
    const failed = this.jobs[courseId]?.failed ?? [];
    this.dismiss(courseId);
    return this.download(courseId, failed);
  }

  /** Puts the report of a finished run away. */
  dismiss(courseId: number): void {
    if (this.jobs[courseId]?.running) return;
    this.jobs = Object.fromEntries(
      Object.entries(this.jobs).filter(([id]) => Number(id) !== courseId),
    );
  }

  async keep(courseId: number, on: boolean, items: readonly CourseItem[]): Promise<void> {
    await this.library.keep(this.app.required().owner, courseId, on);
    if (on) await this.download(courseId, await this.due(items));
  }

  /** Downloads what is new in a course that is kept in the vault. */
  async autoSync(courseId: number, sections: readonly Section[]): Promise<void> {
    const current = this.app.current();
    if (!current) return;
    const files = await this.library.account(accountKey(current.account));
    if (!files.keep.includes(courseId)) return;
    const courses = coursesResource(this.app);
    if (!courses.value?.some((course) => course.id === courseId)) await courses.ensure(0);
    const course = courses.value?.find((entry) => entry.id === courseId);
    if (!course) return;
    const root = downloadRoot(this.app.settings.folder);
    await this.download(courseId, await this.due(courseItems(root, course, sections)));
  }

  private async due(items: readonly CourseItem[]): Promise<CourseItem[]> {
    const files = await this.library.account(this.app.required().owner);
    return items.filter((item) => isPending(files, item) && item.size <= LARGE_BYTES);
  }

  private async run(courseId: number, queue: Queue): Promise<void> {
    const live = () => this.queues.get(courseId) === queue;
    try {
      await this.library.reserve(this.app.required().owner, queue.items);
    } catch (error) {
      this.app.report(error);
    }
    while (queue.items.length && !queue.stopped) {
      await drain(
        () => queue.items.shift(),
        PARALLEL,
        async (item) => {
          this.queued.delete(item.key);
          let failed = false;
          let stored: Stored | null = null;
          try {
            stored = await this.fetch(item, () => !queue.stopped);
          } catch {
            failed = true;
          }
          queue.keys.delete(item.key);
          if (!live()) return;
          this.patch(courseId, (job) => ({
            ...job,
            done: job.done + (stored ? 1 : 0),
            failed: failed ? [...job.failed, item] : job.failed,
          }));
        },
      );
    }
    if (!live()) return;
    this.queues.delete(courseId);
    this.patch(courseId, (job) => ({ ...job, running: false }));
  }

  private async transfer(item: CourseItem, wanted: () => boolean): Promise<Stored | null> {
    const { client, owner } = this.app.required();
    this.errors = Object.fromEntries(
      Object.entries(this.errors).filter(([key]) => key !== item.key),
    );
    try {
      const data = await client.download(item.url);
      const current = this.app.current();
      if (!wanted() || !current || accountKey(current.account) !== owner) return null;
      const exact = !item.external && item.size > 0 && !item.type.startsWith("text/");
      if (exact && data.byteLength !== item.size) throw new Incomplete();
      return await this.library.store(owner, item, data);
    } catch (error) {
      if (error instanceof MoodleError && error.kind === "key-invalid") await this.app.expire();
      else this.errors = { ...this.errors, [item.key]: this.explain(error) };
      throw error;
    }
  }

  private explain(error: unknown): string {
    if (error instanceof Incomplete) return t("courses.incomplete");
    if (error instanceof MoodleError) return describe(error, this.app.report);
    this.app.report(error);
    return t("courses.writeFailed");
  }

  private put(courseId: number, job: Job): void {
    this.jobs = { ...this.jobs, [courseId]: job };
  }

  private patch(courseId: number, change: (job: Job) => Job): void {
    const job = this.jobs[courseId];
    if (job) this.put(courseId, change(job));
  }

  private async reload(): Promise<void> {
    const current = this.app.current();
    if (!current) return;
    this.snapshot = await this.library.account(accountKey(current.account));
    this.ready = true;
    this.version += 1;
  }
}

const COURSE_FILES = Symbol("course files");

export function courseFiles(app: App): CourseFiles {
  return app.feature(COURSE_FILES, () => new CourseFiles(app));
}

export function coursesResource(app: App) {
  return app.resource<Course[]>("files:courses", (client, account) =>
    fetchCourses(client, account.userId),
  );
}

/** A course page; a fresh answer also brings a kept course up to date. */
export function contentsResource(app: App, courseId: number) {
  return app.resource<Section[]>(`files:contents:${courseId}`, async (client, account) => {
    const sections = await fetchContents(client, courseId);
    if (app.account === account) {
      void courseFiles(app).autoSync(courseId, sections).catch(app.report);
    }
    return sections;
  });
}
