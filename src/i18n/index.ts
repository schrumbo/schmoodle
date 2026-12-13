import { assignments } from "./en/assignments";
import { common } from "./en/common";
import { courses } from "./en/courses";
import { grading } from "./en/grading";
import { news } from "./en/news";
import { signin } from "./en/signin";

/** The language of the UI, for dates, numbers and sorting. */
export const LOCALE = "en-GB";

const en = { ...common, ...signin, ...courses, ...assignments, ...grading, ...news };
/** A text the UI can show. */
export type TextKey = keyof typeof en;

/** A counted text, given as `key_one` and `key_other`. */
export type CountKey = {
  [K in TextKey]: K extends `${infer Base}_other` ? Base : never;
}[TextKey];

type Values = Readonly<Record<string, string | number>>;

/** `key` as text, with `{name}` placeholders filled. */
export function t(key: TextKey, values: Values = {}): string {
  return en[key].replace(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));
}

/** The counted form of `key` for `count`, which fills `{count}`. */
export function tn(key: CountKey, count: number, values: Values = {}): string {
  const form = new Intl.PluralRules(LOCALE).select(count) === "one" ? "one" : "other";
  return t([key, form].join("_") as TextKey, { ...values, count });
}
