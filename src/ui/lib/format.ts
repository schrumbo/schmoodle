import { LOCALE } from "../../i18n";

const DAY = 86_400_000;

/** Date and time of a Unix time in seconds, e.g. “Fri, 18 Dec, 23:59”. */
export function dateTime(seconds: number): string {
  const date = new Date(seconds * 1000);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(LOCALE, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** How far a Unix time in seconds is from `now`, e.g. “in 3 days”, “yesterday”, “in 2 hours”. */
export function relative(seconds: number, now = Date.now()): string {
  const format = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
  const then = seconds * 1000;
  const days = Math.round(
    (new Date(then).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY,
  );
  const difference = then - now;
  if (Math.abs(difference) < 3_600_000)
    return format.format(Math.round(difference / 60_000), "minute");
  if (days === 0) return format.format(Math.round(difference / 3_600_000), "hour");
  if (Math.abs(days) < 60) return format.format(days, "day");
  return format.format(Math.round(days / 30), "month");
}

/** A file size in the units people read, e.g. “1.2 MB”. */
export function fileSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  const step = bytes > 0 ? Math.min(units.length - 1, Math.floor(Math.log10(bytes) / 3)) : 0;
  const value = bytes / 1000 ** step;
  const digits = step > 0 && value < 10 ? 1 : 0;
  return `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: digits }).format(value)} ${units[step]}`;
}
