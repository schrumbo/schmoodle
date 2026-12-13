import { JsonFile } from "../storage/json-file";
import type { TextFile, VaultFiles } from "../storage/ports";
import { NO_FILES, parseManifest } from "./manifest";
import type { AccountFiles, Entry, Manifest } from "./manifest";
import { fold, safeName, splitName, withSuffix } from "./names";

/** A folder on the way to a file. An empty name adds no level but is still followed. */
export interface Folder {
  readonly id: string;
  readonly name: string;
  /** Tells apart folders that Moodle gives the same name. */
  readonly hint?: string;
}

/** A file in Moodle and where it belongs in the vault. */
export interface Item {
  /** Stays the same for all versions of the file. */
  readonly key: string;
  /** The download folder, already a safe path. */
  readonly root: string;
  readonly folders: readonly Folder[];
  readonly name: string;
  readonly size: number;
  readonly modified: number;
}

/** How the vault stands towards Moodle for one file. */
export type FileState = "new" | "current" | "update" | "changed" | "removed";

export interface Status {
  readonly state: FileState;
  /** Where the downloaded file is; empty when there is none. */
  readonly path: string;
  /** The user changed the file since it was written. */
  readonly edited: boolean;
}

/** What `store` did: nothing to write, a new file, an update in place, or a copy next to it. */
export interface Stored {
  readonly path: string;
  readonly written: "kept" | "created" | "updated" | "copied";
}

const changedRemotely = (entry: Entry, item: Item) =>
  entry.modified !== item.modified || entry.size !== item.size;

/** Whether Moodle has something the user has not had yet. */
export function isPending(files: AccountFiles, item: Item): boolean {
  const entry = files.files[item.key];
  return !entry || changedRemotely(entry, item);
}

async function sha256(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

function day(seconds: number): string {
  const date = seconds > 0 ? new Date(seconds * 1000) : new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/**
 * Writes Moodle files into the vault and remembers what it wrote. A file whose content is not
 * what was written is never replaced.
 */
export class Library {
  private readonly manifest: JsonFile<Manifest>;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly vault: VaultFiles,
    storage: TextFile,
  ) {
    this.manifest = new JsonFile(storage, () => ({ accounts: {} }), parseManifest);
  }

  /** Calls `listener` after every change until the returned function is called. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async account(owner: string): Promise<AccountFiles> {
    return (await this.manifest.load()).accounts[owner] ?? NO_FILES;
  }

  async keep(owner: string, courseId: number, on: boolean): Promise<void> {
    await this.locked(() =>
      this.change(owner, (files) => ({
        ...files,
        keep: [...files.keep.filter((id) => id !== courseId), ...(on ? [courseId] : [])],
      })),
    );
  }

  async status(owner: string, item: Item): Promise<Status> {
    const entry = (await this.account(owner)).files[item.key];
    if (!entry) return { state: "new", path: "", edited: false };
    const changed = changedRemotely(entry, item);
    if (!entry.path || !(await this.vault.exists(entry.path))) {
      return { state: changed ? "update" : "removed", path: "", edited: false };
    }
    const edited = await this.isEdited(entry);
    const state = changed ? "update" : edited ? "changed" : "current";
    return { state, path: entry.path, edited };
  }

  /** Fixes the vault folders of `items` in their order, so that names do not depend on timing. */
  async reserve(owner: string, items: readonly Item[]): Promise<void> {
    await this.locked(async () => {
      for (const item of items) await this.folderFor(owner, item);
    });
  }

  /** Writes `data`, the current version of `item`, wherever that loses nothing. */
  store(owner: string, item: Item, data: ArrayBuffer): Promise<Stored> {
    return this.locked(async () => {
      const hash = await sha256(data);
      const entry = (await this.account(owner)).files[item.key];
      const record = async (
        path: string,
        flags: { adopted: boolean; copy: boolean },
        ours = true,
      ) => {
        const stat = ours ? await this.vault.stat?.(path) : null;
        const next: Entry = {
          path,
          hash,
          modified: item.modified,
          size: item.size,
          bytes: data.byteLength,
          mtime: stat?.modified ?? 0,
          adopted: flags.adopted,
          copy: flags.copy,
        };
        await this.change(owner, (files) => ({
          ...files,
          files: { ...files.files, [item.key]: next },
        }));
      };

      if (entry?.path && (await this.vault.exists(entry.path))) {
        const now = await this.hashOf(entry.path);
        if (now === hash || (now !== null && hash === entry.hash)) {
          await record(entry.path, entry, now === hash);
          return { path: entry.path, written: "kept" };
        }
        if (now === entry.hash && !entry.adopted) {
          await this.vault.replace(entry.path, data);
          await record(entry.path, entry);
          return { path: entry.path, written: "updated" };
        }
        const current = nameOf(entry.path);
        const { stem, extension } = splitName(current);
        const base = entry.copy
          ? `${stem.replace(/ \d{4}-\d{2}-\d{2}( \(\d+\))?$/, "")}${extension}`
          : current;
        const name = withSuffix(base, ` ${day(item.modified)}`);
        const placed = await this.place(owner, item.key, folderOf(entry.path), name, data, hash);
        await record(placed.path, { adopted: placed.adopted, copy: true });
        return { path: placed.path, written: placed.adopted ? "kept" : "copied" };
      }

      const [folder, name, copy] = entry?.path
        ? [folderOf(entry.path), nameOf(entry.path), entry.copy]
        : [await this.folderFor(owner, item), safeName(item.name, "file"), false];
      const placed = await this.place(owner, item.key, folder, name, data, hash);
      await record(placed.path, { adopted: placed.adopted, copy });
      return { path: placed.path, written: placed.adopted ? "kept" : "created" };
    });
  }

  /** Follows a file or folder the user renamed or moved, for every account. */
  moved(from: string, to: string): Promise<void> {
    return this.locked(async () => {
      const gone = to.split("/").some((part) => part.startsWith("."));
      const below = (path: string) => path === from || path.startsWith(`${from}/`);
      const after = (path: string) => `${to}${path.slice(from.length)}`;
      const before = await this.manifest.load();
      const affected = Object.values(before.accounts).some(
        (files) =>
          Object.values(files.files).some((entry) => below(entry.path)) ||
          Object.values(files.folders).some((place) => below(place.path)),
      );
      if (!affected) return;
      await this.manifest.update(({ accounts }) => ({
        accounts: Object.fromEntries(
          Object.entries(accounts).map(([owner, files]) => {
            const taken = new Set(
              Object.values(files.files)
                .filter((entry) => below(entry.path))
                .map((entry) => fold(after(entry.path))),
            );
            const entries = Object.entries(files.files).map(([key, entry]) => {
              if (below(entry.path)) {
                return [key, { ...entry, path: gone ? "" : after(entry.path) }];
              }
              return [key, taken.has(fold(entry.path)) ? { ...entry, path: "" } : entry];
            });
            const folders = Object.entries(files.folders).flatMap(([key, place]) => {
              if (!below(place.path)) return [[key, place]];
              return gone ? [] : [[key, { root: place.root, path: after(place.path) }]];
            });
            return [
              owner,
              {
                files: Object.fromEntries(entries) as AccountFiles["files"],
                folders: Object.fromEntries(folders) as AccountFiles["folders"],
                keep: files.keep,
              },
            ];
          }),
        ),
      }));
      this.changed();
    });
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  private async change(
    owner: string,
    update: (files: AccountFiles) => AccountFiles,
  ): Promise<void> {
    await this.manifest.update(({ accounts }) => ({
      accounts: { ...accounts, [owner]: update(accounts[owner] ?? NO_FILES) },
    }));
    this.changed();
  }

  private async hashOf(path: string): Promise<string | null> {
    try {
      return await sha256(await this.vault.read(path));
    } catch {
      return null;
    }
  }

  private async isEdited(entry: Entry): Promise<boolean> {
    const stat = await this.vault.stat?.(entry.path);
    if (stat) {
      if (stat.size !== entry.bytes) return true;
      if (entry.mtime && stat.modified === entry.mtime) return false;
    }
    return (await this.hashOf(entry.path)) !== entry.hash;
  }

  private async folderFor(owner: string, item: Item): Promise<string> {
    let path = item.root;
    for (const folder of item.folders) {
      const files = await this.account(owner);
      const known = files.folders[folder.id];
      if (known?.root === item.root) {
        path = known.path;
        continue;
      }
      if (folder.name) {
        const taken = new Set(Object.values(files.folders).map((place) => fold(place.path)));
        const name = safeName(folder.name, "folder");
        let candidate = join(path, name);
        if (folder.hint && taken.has(fold(candidate))) {
          candidate = join(path, withSuffix(name, ` (${safeName(folder.hint, "2")})`));
        }
        for (let count = 2; taken.has(fold(candidate)); count += 1) {
          candidate = join(path, withSuffix(name, ` (${count})`));
        }
        path = candidate;
      }
      const place = { root: item.root, path };
      await this.change(owner, (all) => ({
        ...all,
        folders: { ...all.folders, [folder.id]: place },
      }));
    }
    return path;
  }

  /** Creates the file under the first name that is free, or takes an identical one found there. */
  private async place(
    owner: string,
    key: string,
    folder: string,
    name: string,
    data: ArrayBuffer,
    hash: string,
  ): Promise<{ path: string; adopted: boolean }> {
    const claimed = new Set(
      Object.entries((await this.account(owner)).files)
        .filter(([other]) => other !== key)
        .map(([, entry]) => fold(entry.path)),
    );
    for (let count = 1; count < 1000; count += 1) {
      const path = join(folder, count === 1 ? name : withSuffix(name, ` (${count})`));
      if (claimed.has(fold(path))) continue;
      if (!(await this.vault.exists(path))) {
        await this.vault.create(path, data);
        return { path, adopted: false };
      }
      if ((await this.hashOf(path)) === hash) return { path, adopted: true };
    }
    throw new Error(`no free name for ${join(folder, name)}`);
  }
}
