import type { CourseItem } from "../../core/files/course";
import type { Folder } from "../../core/files/library";
import { safePath } from "../../core/files/names";
import { drain } from "../../core/files/pool";
import type { App } from "../state/app.svelte";
import { courseFiles } from "./downloads.svelte";

/** A Moodle file another feature wants in the vault. */
export interface MoodleFile {
  /** Stays the same across versions of the file, e.g. `submission:12:7/report.pdf`. */
  readonly key: string;
  readonly name: string;
  /** The `fileurl` Moodle listed. */
  readonly url: string;
  /** `filesize`, `timemodified` and `mimetype` as Moodle listed them. */
  readonly size: number;
  readonly modified: number;
  readonly type?: string;
  /** `isexternalfile`: the listed size is then not checked. */
  readonly external?: boolean;
  /** Subfolders below the target folder. */
  readonly folders?: readonly string[];
}

/**
 * What became of one file: `saved` was written now, `present` needed no download, `skipped`
 * was deleted by the user or cancelled, `failed` carries what to tell the user.
 */
export interface SavedFile {
  readonly key: string;
  readonly path: string;
  readonly outcome: "saved" | "present" | "skipped" | "failed";
  readonly error: string;
}

export interface StoreOptions {
  /** Also bring back files the user deleted, because they asked for them. */
  readonly restore?: boolean;
  /** Return false to stop; files already on the way are dropped. */
  readonly wanted?: () => boolean;
  readonly progress?: (done: number, total: number) => void;
}

function toItem(root: string, file: MoodleFile): CourseItem {
  const inner = file.folders ?? [];
  const folders: Folder[] = [
    { id: `f:${root}`, name: "" },
    ...inner.map((name, depth) => ({
      id: `f:${root}/${inner.slice(0, depth + 1).join("/")}`,
      name,
    })),
  ];
  return {
    key: `x:${root}/${file.key}`,
    root,
    folders,
    name: file.name,
    size: file.size,
    modified: file.modified,
    url: file.url,
    type: file.type ?? "",
    external: file.external ?? false,
  };
}

/**
 * Stores Moodle files under the vault folder `folder` with the safety of course downloads: a
 * file the user changed is never overwritten (the new version gets a date next to it), a file
 * that is not ours is never replaced, and renames and moves are followed. It does not ask
 * before large files; that is the caller's part. Results are in the order of `files`.
 */
export async function storeFiles(
  app: App,
  folder: string,
  files: readonly MoodleFile[],
  options: StoreOptions = {},
): Promise<SavedFile[]> {
  const root = safePath(folder);
  if (!root) throw new Error(`not a vault folder: ${folder}`);
  const { owner } = app.required();
  const downloads = courseFiles(app);
  const wanted = options.wanted ?? (() => true);
  const items = files.map((file) => toItem(root, file));
  await downloads.library.reserve(owner, items);
  const results = new Array<SavedFile>(files.length);
  const queue = items.map((item, index) => ({ item, index }));
  let done = 0;
  await drain(
    () => queue.shift(),
    3,
    async ({ item, index }) => {
      const key = files[index]?.key ?? "";
      const result = (outcome: SavedFile["outcome"], path = "", error = "") => {
        results[index] = { key, path, outcome, error };
      };
      try {
        const status = await downloads.library.status(owner, item);
        if (status.state === "current" || status.state === "changed") {
          result("present", status.path);
        } else if ((status.state === "removed" && !options.restore) || !wanted()) {
          result("skipped");
        } else {
          const stored = await downloads.fetch(item, wanted);
          if (!stored) result("skipped");
          else result(stored.written === "kept" ? "present" : "saved", stored.path);
        }
      } catch {
        result("failed", "", downloads.errors[item.key] ?? "");
      }
      options.progress?.((done += 1), files.length);
    },
  );
  return results;
}
