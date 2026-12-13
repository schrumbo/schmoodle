import { list, number, record, text } from "../moodle/parse";

/** What was written for one Moodle file. */
export interface Entry {
  /** Where it is in the vault; empty once something else took that place. */
  readonly path: string;
  /** Moodle's time and size of the version that was written. */
  readonly modified: number;
  readonly size: number;
  /** SHA-256 and length of the bytes that were written, and the file's time afterwards. */
  readonly hash: string;
  readonly bytes: number;
  readonly mtime: number;
  /** The file was already there with the same content, so it is never replaced. */
  readonly adopted: boolean;
  /** The path carries a date because the previous file had been changed. */
  readonly copy: boolean;
}

/** Where a folder of Moodle ended up, under the download folder it was created in. */
export interface FolderPlace {
  readonly root: string;
  readonly path: string;
}

/** Everything remembered for one account. */
export interface AccountFiles {
  readonly files: Readonly<Record<string, Entry>>;
  readonly folders: Readonly<Record<string, FolderPlace>>;
  /** Courses whose new files are downloaded by themselves. */
  readonly keep: readonly number[];
}

/** The manifest of downloaded files, per account. */
export interface Manifest {
  readonly accounts: Readonly<Record<string, AccountFiles>>;
}

export const NO_FILES: AccountFiles = { files: {}, folders: {}, keep: [] };

function entry(value: unknown): Entry | null {
  const raw = record(value);
  if (typeof raw["path"] !== "string" || !text(raw["hash"])) return null;
  return {
    path: raw["path"],
    hash: text(raw["hash"]),
    modified: number(raw["modified"]),
    size: number(raw["size"]),
    bytes: number(raw["bytes"]),
    mtime: number(raw["mtime"]),
    adopted: raw["adopted"] === true,
    copy: raw["copy"] === true,
  };
}

function account(value: unknown): AccountFiles {
  const raw = record(value);
  return {
    files: Object.fromEntries(
      Object.entries(record(raw["files"])).flatMap(([key, item]) => {
        const parsed = entry(item);
        return parsed ? [[key, parsed]] : [];
      }),
    ),
    folders: Object.fromEntries(
      Object.entries(record(raw["folders"])).map(([key, item]) => [
        key,
        { root: text(record(item)["root"]), path: text(record(item)["path"]) },
      ]),
    ),
    keep: list(raw["keep"]).map(number).filter(Boolean),
  };
}

/** A stored manifest, or null when the file is damaged. */
export function parseManifest(value: unknown): Manifest | null {
  const { accounts } = record(value);
  if (typeof accounts !== "object" || accounts === null || Array.isArray(accounts)) return null;
  return {
    accounts: Object.fromEntries(
      Object.entries(accounts as Record<string, unknown>).map(([owner, item]) => [
        owner,
        account(item),
      ]),
    ),
  };
}
