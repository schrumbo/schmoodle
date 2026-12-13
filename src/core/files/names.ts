const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *$/i;
const INVISIBLE = /[\p{Cc}\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/gu;
const MAX_CHARS = 100;
const MAX_BYTES = 200;

const trimmed = (part: string) => part.replace(/^[. ]+|[. ]+$/g, "");

function cut(part: string, chars: number, bytes: number): string {
  const encoder = new TextEncoder();
  let out = "";
  let used = 0;
  let count = 0;
  for (const char of part) {
    used += encoder.encode(char).length;
    count += 1;
    if (count > chars || used > bytes) break;
    out += char;
  }
  return out;
}

/** A name split before its extension, which is empty or starts with a dot. */
export function splitName(name: string): { stem: string; extension: string } {
  const extension = /^.+?(\.[^. ]{1,16})$/su.exec(name)?.[1] ?? "";
  return { stem: name.slice(0, name.length - extension.length), extension };
}

/** `name` as one path segment that every system and Obsidian's links accept. */
export function safeName(name: string, fallback: string): string {
  const clean = trimmed(
    name
      .normalize("NFC")
      .replace(INVISIBLE, " ")
      .replace(/[\\/]+/g, "-")
      .replace(/\s*:\s*/g, " - ")
      .replace(/[*?"<>|[\]#^]/g, " ")
      .replace(/\s+/g, " "),
  );
  const split = splitName(clean);
  const extension = split.extension;
  let stem = trimmed(split.stem);
  const first = stem.split(".")[0] ?? "";
  if (RESERVED.test(first)) stem = `${first.trim()}_${stem.slice(first.length)}`;
  const room = MAX_BYTES - new TextEncoder().encode(extension).length;
  stem = trimmed(cut(stem, MAX_CHARS - [...extension].length, room));
  return stem ? `${stem}${extension}` : fallback;
}

/** A vault folder path made of safe segments; empty when nothing usable is left. */
export function safePath(path: string): string {
  return path
    .split(/[\\/]/)
    .map((part) => safeName(part, ""))
    .filter(Boolean)
    .join("/");
}

/** `name` with `suffix` before its extension, still within the length limits. */
export function withSuffix(name: string, suffix: string): string {
  const { stem, extension } = splitName(name);
  const room = MAX_BYTES - new TextEncoder().encode(`${suffix}${extension}`).length;
  return `${trimmed(cut(stem, MAX_CHARS - [...suffix, ...extension].length, room))}${suffix}${extension}`;
}

/** The form in which two paths are the same file on a case-insensitive disk. */
export function fold(path: string): string {
  return path.normalize("NFC").toLowerCase();
}
