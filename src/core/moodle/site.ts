import { MoodleError } from "./errors";
import { md5 } from "./md5";

const ENDPOINTS = [
  "/login/",
  "/my/",
  "/course/",
  "/calendar/",
  "/mod/",
  "/webservice/",
  "/user/",
  "/admin/",
  "/auth/",
  "/grade/",
  "/message/",
  "/lib/",
  "/blocks/",
  "/pluginfile.php",
  "/index.php",
  "/draftfile.php",
];

/** Where a Moodle lives, without a trailing slash. */
export interface Site {
  readonly address: string;
}

function isLoopback(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return bare === "localhost" || bare === "::1" || /^127(\.\d{1,3}){3}$/.test(bare);
}

function toUrl(address: string): URL {
  const trimmed = address.trim().replace(/^webcal:\/\//i, "https://");
  if (!trimmed) throw new MoodleError("address");
  try {
    return new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
  } catch {
    throw new MoodleError("address");
  }
}

/** The Moodle behind any address a user may paste: the site, a course page or the calendar export. */
export function parseSite(address: string): Site {
  const url = toUrl(address);
  if (url.protocol === "http:" && !isLoopback(url.hostname)) throw new MoodleError("insecure");
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new MoodleError("address");
  const cuts = ENDPOINTS.map((end) => url.pathname.indexOf(end)).filter((at) => at >= 0);
  const path = url.pathname.slice(0, cuts.length ? Math.min(...cuts) : url.pathname.length);
  return { address: `${url.protocol}//${url.host}${path.replace(/\/+$/, "")}` };
}

const LINK = /^[a-z][a-z0-9+.-]*:\/\/token=(.+)$/i;

/**
 * Moodle's page that signs someone in with whatever their school uses and hands a key to an
 * app. `shown` keeps the resulting link on the page, for copying by hand.
 */
export function launchPage(site: Site, passport: string, shown = false): string {
  const query = new URLSearchParams({
    service: "moodle_mobile_app",
    passport,
    urlscheme: "schmoodle",
    ...(shown ? { confirmed: "1" } : {}),
  });
  return `${site.address}/admin/tool/mobile/launch.php?${query.toString()}`;
}

/**
 * Moodle's login page. A site with password login hands out keys only right after a login
 * that follows a visit to {@link launchPage}.
 */
export function loginPage(site: Site): string {
  return `${site.address}/login/index.php`;
}

/** Whether an address is the link such a sign-in ends with. */
export function isKeyLink(address: string): boolean {
  return LINK.test(address.trim());
}

/** What someone pasted or a sign-in ended with: a key, and for a link who it says it is from. */
export interface SignInKey {
  readonly key: string;
  readonly siteId: string | null;
}

/** Reads a sign-in link, or takes the input as the key itself. */
export function readKey(input: string): SignInKey {
  const typed = input.trim();
  const packed = LINK.exec(typed)?.[1];
  if (packed === undefined) return { key: typed, siteId: null };
  let parts: string[];
  try {
    const body = decodeURIComponent(packed);
    const slashed = body.length % 4 === 1 && body.endsWith("/");
    parts = atob(slashed ? body.slice(0, -1) : body).split(":::");
  } catch {
    throw new MoodleError("sign-in-link");
  }
  const [siteId, key] = parts;
  if (!siteId || !key) throw new MoodleError("sign-in-link");
  return { key, siteId };
}

/** Whether a sign-in link was made by one of `roots` for the request that sent `passport`. */
export function answers(siteId: string, roots: readonly string[], passport: string): boolean {
  return roots.some((root) => md5(root + passport) === siteId);
}
