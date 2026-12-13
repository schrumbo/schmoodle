import type { Assignment, MoodleFile, Submission } from "../moodle/assignments";
import { countWords, moodleName, typeAllowed } from "./checks";

/** A vault file the user chose to hand in. */
export interface Added {
  readonly path: string;
  readonly name: string;
}

/** What happens to the online text. */
export type DraftText =
  | { readonly mode: "keep" }
  | { readonly mode: "write"; readonly markdown: string; readonly source: string }
  | { readonly mode: "remove" };

/** The user's intended changes to one submission; survives closing and failures. */
export interface Draft {
  readonly added: readonly Added[];
  /** Keys of files in Moodle the user takes out, see `fileKey`. */
  readonly removed: readonly string[];
  readonly text: DraftText;
}

export const NO_CHANGES: Draft = { added: [], removed: [], text: { mode: "keep" } };

/** Names one file of a submission. */
export function fileKey(file: { readonly name: string; readonly path?: string }): string {
  return `${file.path ?? "/"}${file.name}`;
}

export function hasChanges(draft: Draft): boolean {
  return draft.added.length > 0 || draft.removed.length > 0 || draft.text.mode !== "keep";
}

/** A vault file as it will appear in Moodle; `size` is null when it no longer exists. */
export interface PlannedFile extends Added {
  readonly moodleName: string;
  readonly size: number | null;
  readonly replaces: boolean;
}

/** Exactly what Moodle will hold afterwards. */
export interface Plan {
  readonly kept: readonly MoodleFile[];
  readonly removed: readonly MoodleFile[];
  readonly added: readonly PlannedFile[];
  readonly text: DraftText | { readonly mode: "none" };
  readonly words: number;
  readonly filesChanged: boolean;
  readonly textChanged: boolean;
}

export function planSubmission(
  assignment: Assignment,
  current: Submission | null,
  draft: Draft,
  size: (path: string) => number | null,
): Plan {
  const existing = current?.files ?? [];
  const names = new Set(
    (assignment.files ? draft.added : []).map((file) => fileKey({ name: moodleName(file.name) })),
  );
  const gone = (file: MoodleFile) =>
    assignment.files !== null &&
    (draft.removed.includes(fileKey(file)) || names.has(fileKey(file)));
  const kept = existing.filter((file) => !gone(file));
  const removed = existing.filter(gone);
  const added = (assignment.files ? draft.added : []).map((file) => {
    const name = moodleName(file.name);
    return {
      ...file,
      moodleName: name,
      size: size(file.path),
      replaces: existing.some((old) => fileKey(old) === fileKey({ name })),
    };
  });

  const stored = current?.text?.value ?? "";
  const wanted = assignment.onlineText ? draft.text : ({ mode: "keep" } as const);
  const written = wanted.mode === "write" ? countWords(wanted.markdown) : 0;
  const empty =
    wanted.mode === "remove" ||
    (wanted.mode === "write" && !wanted.markdown.trim()) ||
    (wanted.mode === "keep" && !stored);
  const text = empty ? ({ mode: "none" } as const) : wanted;
  return {
    kept,
    removed,
    added,
    text,
    words: text.mode === "keep" ? countWords(stored) : written,
    filesChanged: added.length > 0 || removed.length > 0,
    textChanged: text.mode === "write" || (text.mode === "none" && Boolean(stored)),
  };
}

/** Why a plan cannot be sent as it is. */
export type Problem =
  | { readonly kind: "unchanged" }
  | { readonly kind: "empty" }
  | { readonly kind: "too-many"; readonly max: number }
  | { readonly kind: "too-big"; readonly name: string; readonly max: number }
  | { readonly kind: "type"; readonly name: string }
  | { readonly kind: "missing"; readonly name: string }
  | { readonly kind: "same-name"; readonly name: string }
  | { readonly kind: "no-name"; readonly name: string }
  | { readonly kind: "words"; readonly count: number; readonly limit: number };

export function problemsOf(assignment: Assignment, plan: Plan): Problem[] {
  const found: Problem[] = [];
  const rules = assignment.files;
  const seen = new Set<string>();
  for (const file of plan.added) {
    const name = file.name;
    if (!file.moodleName) found.push({ kind: "no-name", name });
    else if (seen.has(file.moodleName)) found.push({ kind: "same-name", name: file.moodleName });
    seen.add(file.moodleName);
    if (file.size === null) found.push({ kind: "missing", name });
    else if (rules?.maxBytes && file.size > rules.maxBytes)
      found.push({ kind: "too-big", name, max: rules.maxBytes });
    if (rules && !typeAllowed(file.moodleName, rules.types)) found.push({ kind: "type", name });
  }
  const count = plan.kept.length + plan.added.length;
  if (rules && rules.maxFiles > 0 && plan.added.length && count > rules.maxFiles)
    found.push({ kind: "too-many", max: rules.maxFiles });
  const limit = assignment.onlineText?.wordLimit ?? 0;
  if (limit && plan.text.mode === "write" && plan.words > limit)
    found.push({ kind: "words", count: plan.words, limit });
  if (!plan.filesChanged && !plan.textChanged) found.push({ kind: "unchanged" });
  else if (!count && plan.text.mode === "none") found.push({ kind: "empty" });
  return found;
}
