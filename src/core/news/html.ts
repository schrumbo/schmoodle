const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** A name as Moodle formats it, back as plain text. */
export function plainName(name: string): string {
  return name
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (!code.startsWith("#")) return ENTITIES[code.toLowerCase()] ?? whole;
      const point =
        code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    })
    .trim();
}

/** A link from Moodle that is safe to follow; `file` needs the key and opens in Moodle instead. */
export interface WebLink {
  readonly href: string;
  readonly file: boolean;
}

/** `url` as found in Moodle HTML, or null when it must not be followed. */
export function webLink(url: string, site: string): WebLink | null {
  if (!url.trim()) return null;
  const base = new URL(`${site}/`);
  let parsed: URL;
  try {
    parsed = new URL(url.trim(), base);
  } catch {
    return null;
  }
  if (parsed.protocol === "mailto:") return { href: parsed.href, file: false };
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  for (const name of [...parsed.searchParams.keys()]) {
    if (/^(ws|private)?token$|^sesskey$/i.test(name)) parsed.searchParams.delete(name);
  }
  parsed.username = "";
  parsed.password = "";
  const file =
    parsed.origin === base.origin &&
    /\/(tokenpluginfile|pluginfile|draftfile)\.php/i.test(parsed.pathname);
  return { href: parsed.href, file };
}

/** The Moodle pages news and sending link to. */
export const moodlePages = (site: string) => ({
  discussion: (id: number) => `${site}/mod/forum/discuss.php?d=${id}`,
  forum: (id: number) => `${site}/mod/forum/view.php?f=${id}`,
  messages: () => `${site}/message/index.php`,
  calendar: (courseId: number) => `${site}/calendar/view.php?view=month&course=${courseId}`,
  notifications: () => `${site}/message/output/popup/notifications.php`,
});
