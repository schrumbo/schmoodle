import type { VaultFiles } from "../storage/ports";

const MAX_NAME = 80;

/** `name` as a file or folder name Obsidian accepts everywhere. */
export function fileName(name: string): string {
  const clean = [...name]
    .map((char) => (char < " " || '\\/:*?"<>|#^[]'.includes(char) ? " " : char))
    .join("")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+/, "");
  return (
    [...clean]
      .slice(0, MAX_NAME)
      .join("")
      .replace(/[. ]+$/, "") || "_"
  );
}

/** `2026-12-24` of a Unix time, in local time. */
export function day(seconds: number): string {
  const date = new Date(seconds * 1000);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/**
 * Writes a note to `folder/name.md` without ever replacing one: the same content is reused,
 * anything else gets the next free number. Returns the path.
 */
export async function saveNote(
  vault: VaultFiles,
  folder: string,
  name: string,
  content: string,
): Promise<string> {
  const data = new TextEncoder().encode(content);
  for (let count = 1; ; count += 1) {
    const path = `${folder}/${name}${count > 1 ? ` ${count}` : ""}.md`;
    if (!(await vault.exists(path))) {
      try {
        await vault.create(path, data.buffer);
        return path;
      } catch (error) {
        if (!(await vault.exists(path))) throw error;
      }
    }
    if (new TextDecoder().decode(await vault.read(path)) === content) return path;
  }
}
