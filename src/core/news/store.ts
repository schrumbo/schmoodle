import { flag, list, number, record, text } from "../moodle/parse";
import { JsonFile } from "../storage/json-file";
import type { TextFile } from "../storage/ports";
import { EMPTY_DRAFT, parseDraft, type Draft } from "./draft";
import type { Seen } from "./feed";
import type { Job, Recipient } from "./send";

const SEEN_LIMIT = 1000;

/** What one account keeps on this device. */
export interface Kept {
  readonly draft: Draft;
  readonly job: Job | null;
  readonly seen: Seen;
}

const NOTHING: Kept = { draft: EMPTY_DRAFT, job: null, seen: {} };

interface Content {
  readonly accounts: Readonly<Record<string, Kept>>;
}

function parseRecipient(value: unknown): Recipient {
  const each = record(value);
  return {
    id: number(each["id"]),
    name: text(each["name"]),
    messageId: number(each["messageId"]),
    confirmed: flag(each["confirmed"]),
    reason: text(each["reason"]),
  };
}

function parseJob(value: unknown): Job | null {
  const job = record(value);
  if (!text(job["html"]) && !text(job["title"])) return null;
  const trouble = record(job["trouble"]);
  const base = {
    courseId: number(job["courseId"]),
    courseName: text(job["courseName"]),
    title: text(job["title"]),
    html: text(job["html"]),
    attempted: flag(job["attempted"]),
    trouble: trouble["kind"] ? (job["trouble"] as Job["trouble"]) : null,
  };
  const single = {
    ...base,
    known: list(job["known"]).map(number),
    createdId: number(job["createdId"]),
    confirmed: flag(job["confirmed"]),
  };
  switch (job["kind"]) {
    case "announcement":
      return { ...single, kind: "announcement", forumId: number(job["forumId"]) };
    case "date":
      return {
        ...single,
        kind: "date",
        start: number(job["start"]),
        duration: number(job["duration"]),
      };
    case "message":
      return {
        ...base,
        kind: "message",
        after: number(job["after"]),
        recipients: list(job["recipients"]).map(parseRecipient),
      };
    default:
      return null;
  }
}

function parse(value: unknown): Content | null {
  const accounts = record(value)["accounts"];
  if (typeof accounts !== "object" || accounts === null) return null;
  return {
    accounts: Object.fromEntries(
      Object.entries(record(accounts)).map(([owner, entry]) => {
        const kept = record(entry);
        const seen = Object.fromEntries(
          Object.entries(record(kept["seen"])).map(([id, time]) => [id, number(time)]),
        );
        return [owner, { draft: parseDraft(kept["draft"]), job: parseJob(kept["job"]), seen }];
      }),
    ),
  };
}

/** `seen` with `opened` added, keeping only the newest discussions. */
export function remember(seen: Seen, opened: Seen): Seen {
  const all = Object.entries({ ...seen, ...opened });
  all.sort(([a], [b]) => Number(b) - Number(a));
  return Object.fromEntries(all.slice(0, SEEN_LIMIT));
}

/** Drafts, unfinished sends and opened announcements, per account. */
export class NewsStore {
  private readonly file: JsonFile<Content>;
  private latest: Record<string, Partial<Kept>> = {};
  private writing: Promise<void> | null = null;

  constructor(storage: TextFile) {
    this.file = new JsonFile(storage, () => ({ accounts: {} }), parse);
  }

  async load(owner: string): Promise<Kept> {
    return (await this.file.load()).accounts[owner] ?? NOTHING;
  }

  /** Keeps `change`; quick successive changes share one write. */
  keep(owner: string, change: Partial<Kept>): Promise<void> {
    this.latest[owner] = { ...this.latest[owner], ...change };
    this.writing ??= this.write();
    return this.writing;
  }

  private async write(): Promise<void> {
    let taken: Record<string, Partial<Kept>> = {};
    try {
      await this.file.update((content) => {
        taken = this.latest;
        this.latest = {};
        this.writing = null;
        const accounts = { ...content.accounts };
        for (const [owner, change] of Object.entries(taken)) {
          accounts[owner] = { ...(accounts[owner] ?? NOTHING), ...change };
        }
        return { accounts };
      });
    } catch (error) {
      this.writing = null;
      for (const [owner, change] of Object.entries(taken)) {
        this.latest[owner] = { ...change, ...this.latest[owner] };
      }
      throw error;
    }
  }
}
