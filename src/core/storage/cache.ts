import { record } from "../moodle/parse";
import { JsonFile } from "./json-file";
import type { TextFile } from "./ports";

/** Something fetched and when. */
export interface Cached<T> {
  readonly fetchedAt: number;
  readonly value: T;
}

interface Content {
  readonly owner: string;
  readonly entries: Readonly<Record<string, Cached<unknown>>>;
}

function parse(value: unknown): Content | null {
  const { owner, entries } = record(value);
  if (typeof owner !== "string" || typeof entries !== "object" || entries === null) return null;
  return value as Content;
}

/** The last known state of one account, to show at once and while offline. */
export class Cache {
  private readonly file: JsonFile<Content>;

  constructor(storage: TextFile) {
    this.file = new JsonFile(storage, () => ({ owner: "", entries: {} }), parse);
  }

  /** The entry `key` of `owner`; never another account's. */
  async read<T>(owner: string, key: string): Promise<Cached<T> | null> {
    const content = await this.file.load();
    if (content.owner !== owner) return null;
    return (content.entries[key] as Cached<T> | undefined) ?? null;
  }

  async write<T>(owner: string, key: string, value: T, fetchedAt: number): Promise<void> {
    await this.file.update((content) => ({
      owner,
      entries: {
        ...(content.owner === owner ? content.entries : {}),
        [key]: { fetchedAt, value },
      },
    }));
  }

  clear(): Promise<void> {
    return this.file.remove();
  }
}
