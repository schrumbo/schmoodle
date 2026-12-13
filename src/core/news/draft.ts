import { list, number, record, text } from "../moodle/parse";

export type Kind = "announcement" | "message" | "date";
export type Audience = "all" | "students" | "pick";

export const KINDS: readonly Kind[] = ["announcement", "message", "date"];

/** Moodle's limit for one personal message, in bytes. */
export const MESSAGE_LIMIT = 4096;

/** What the user is writing; kept until it has arrived in Moodle or they discard it. */
export interface Draft {
  readonly kind: Kind;
  readonly courseId: number;
  readonly title: string;
  /** Markdown. */
  readonly body: string;
  readonly audience: Audience;
  readonly picked: readonly number[];
  /** Local start of a date as a datetime input holds it, `2026-12-24T10:00`. */
  readonly when: string;
  readonly minutes: number;
  /** The note the text came from, so links in it resolve. */
  readonly sourcePath: string;
}

export const EMPTY_DRAFT: Draft = {
  kind: "announcement",
  courseId: 0,
  title: "",
  body: "",
  audience: "all",
  picked: [],
  when: "",
  minutes: 0,
  sourcePath: "",
};

export function parseDraft(value: unknown): Draft {
  const draft = record(value);
  const kind = KINDS.find((each) => each === draft["kind"]) ?? "announcement";
  const audience = draft["audience"];
  return {
    kind,
    courseId: number(draft["courseId"]),
    title: text(draft["title"]),
    body: text(draft["body"]),
    audience: audience === "students" || audience === "pick" ? audience : "all",
    picked: list(draft["picked"]).map(number).filter(Boolean),
    when: text(draft["when"]),
    minutes: number(draft["minutes"]),
    sourcePath: text(draft["sourcePath"]),
  };
}

export const hasText = (draft: Draft): boolean => Boolean(draft.title.trim() || draft.body.trim());

/** The Unix time of a datetime input's value, or 0. */
export function startOf(when: string): number {
  const time = when ? new Date(when).getTime() : NaN;
  return Number.isFinite(time) ? Math.floor(time / 1000) : 0;
}

/** A note's text without its properties block. */
export function withoutFrontmatter(markdown: string): string {
  return markdown.replace(/^\uFEFF?---\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)/, "").trim();
}

/** `markdown` added below what is already written; nothing typed is replaced. */
export function appended(body: string, markdown: string): string {
  return body.trim() ? `${body.trimEnd()}\n\n${markdown}` : markdown;
}

/** Whether the text embeds files of the vault, which are not sent along. */
export function embedsFiles(markdown: string): boolean {
  return /!\[\[|!\[[^\]]*\]\((?!https?:\/\/)/.test(markdown);
}

/** Why a draft cannot be sent yet. */
export type Problem =
  "title" | "title-markup" | "body" | "recipients" | "when" | "past" | "too-long";

export function problemOf(
  draft: Draft,
  recipients: number,
  htmlBytes: number,
  now: number,
): Problem | null {
  if (!draft.title.trim()) return "title";
  if (/<[a-z/!?]/i.test(draft.title)) return "title-markup";
  if (draft.kind === "date") {
    const start = startOf(draft.when);
    if (!start) return "when";
    return start * 1000 < now ? "past" : null;
  }
  if (!draft.body.trim()) return "body";
  if (draft.kind === "message") {
    if (!recipients) return "recipients";
    if (htmlBytes > MESSAGE_LIMIT) return "too-long";
  }
  return null;
}

const escaped = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** What Moodle receives: messages have no subject, so the title leads the text. */
export function outgoingHtml(draft: Draft, bodyHtml: string): string {
  if (draft.kind !== "message") return bodyHtml;
  return `<p><strong>${escaped(draft.title.trim())}</strong></p>\n${bodyHtml}`;
}
