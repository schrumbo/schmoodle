import type { GradeSetup } from "../moodle/assignments";

/** What a typed grade means: a value for Moodle (null for no grade), or why it cannot be sent. */
export type Parsed =
  | { readonly ok: true; readonly value: number | null }
  | { readonly ok: false; readonly problem: "not-a-number" | "out-of-range" };

/** Whether two stored grades are the same; Moodle keeps five decimals. */
export function sameGrade(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(a - b) < 0.00001;
}

/** Reads `12`, `12.5` or `12,5`, or a scale position; empty means no grade. */
export function parseGrade(input: string, setup: GradeSetup, steps = 0): Parsed {
  const typed = input.trim();
  if (!typed) return { ok: true, value: null };
  if (!/^\d+(?:[.,]\d{1,5})?$/.test(typed)) return { ok: false, problem: "not-a-number" };
  const value = Number(typed.replace(",", "."));
  const fits =
    setup.kind === "points"
      ? value <= setup.max
      : setup.kind === "scale" && Number.isInteger(value) && value >= 1 && value <= steps;
  return fits ? { ok: true, value } : { ok: false, problem: "out-of-range" };
}

/** A stored grade as people read it: `12.5 / 20`, a scale word, or empty. */
export function formatGrade(
  grade: number | null,
  setup: GradeSetup,
  scale: readonly string[],
  locale: string,
): string {
  if (grade === null || setup.kind === "none") return "";
  if (setup.kind === "scale") return scale[Math.round(grade) - 1] ?? String(grade);
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 5, useGrouping: false });
  return `${number.format(grade)} / ${number.format(setup.max)}`;
}
