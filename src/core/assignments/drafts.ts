import { list, record, text } from "../moodle/parse";
import { JsonFile } from "../storage/json-file";
import type { TextFile } from "../storage/ports";
import { hasChanges, type Draft, type DraftText } from "./plan";

/** One user's drafts by assignment id. */
export type OwnDrafts = Readonly<Record<string, Draft>>;

type Content = Readonly<Record<string, OwnDrafts>>;

function draftText(value: unknown): DraftText {
  const entry = record(value);
  if (entry["mode"] === "remove") return { mode: "remove" };
  if (entry["mode"] !== "write") return { mode: "keep" };
  return { mode: "write", markdown: text(entry["markdown"]), source: text(entry["source"]) };
}

function draft(value: unknown): Draft {
  const entry = record(value);
  return {
    added: list(entry["added"]).flatMap((item) => {
      const file = record(item);
      const path = text(file["path"]);
      return path ? [{ path, name: text(file["name"]) || path }] : [];
    }),
    removed: list(entry["removed"]).map(text).filter(Boolean),
    text: draftText(entry["text"]),
  };
}

function parse(value: unknown): Content | null {
  const owners = record(value);
  if (owners !== value) return null;
  return Object.fromEntries(
    Object.entries(owners).map(([owner, drafts]) => [
      owner,
      Object.fromEntries(Object.entries(record(drafts)).map(([id, item]) => [id, draft(item)])),
    ]),
  );
}

/** `draft` with its vault paths updated after `from` was renamed to `to`. */
export function followRename(draft: Draft, from: string, to: string): Draft {
  const at = (path: string) =>
    path === from ? to : path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path;
  return {
    ...draft,
    added: draft.added.map((file) => {
      const path = at(file.path);
      return path === file.path ? file : { path, name: path.slice(path.lastIndexOf("/") + 1) };
    }),
    text:
      draft.text.mode === "write" && draft.text.source
        ? { ...draft.text, source: at(draft.text.source) }
        : draft.text,
  };
}

/** Unsent submissions, kept on this device per account. */
export class Drafts {
  private readonly file: JsonFile<Content>;

  constructor(storage: TextFile) {
    this.file = new JsonFile<Content>(storage, () => ({}), parse);
  }

  async load(owner: string): Promise<OwnDrafts> {
    return (await this.file.load())[owner] ?? {};
  }

  /** Stores the draft of one assignment; one without changes is dropped. */
  async save(owner: string, assignmentId: number, value: Draft): Promise<void> {
    await this.file.update((content) => {
      const own = Object.fromEntries(
        Object.entries(content[owner] ?? {}).filter(([id]) => id !== String(assignmentId)),
      );
      if (hasChanges(value)) own[assignmentId] = value;
      return { ...content, [owner]: own };
    });
  }

  /** Follows a file or folder the user renamed. */
  async rename(from: string, to: string): Promise<void> {
    await this.file.update((content) =>
      Object.fromEntries(
        Object.entries(content).map(([owner, drafts]) => [
          owner,
          Object.fromEntries(
            Object.entries(drafts).map(([id, item]) => [id, followRename(item, from, to)]),
          ),
        ]),
      ),
    );
  }
}
