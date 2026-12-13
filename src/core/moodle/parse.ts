/** `value` as an object; empty when it is something else. */
export function record(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** `value` as an array; empty when it is something else. */
export function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** `value` as a string; Moodle sends some numbers as strings and the reverse. */
export function text(value: unknown): string {
  if (typeof value === "string") return value;
  return typeof value === "number" ? String(value) : "";
}

/** `value` as a number; 0 when it is none. */
export function number(value: unknown): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  const parsed = typeof value === "string" ? Number(value.trim()) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : 0;
}

/** `value` as a yes or no; Moodle writes these as booleans, 0/1 or "0"/"1". */
export function flag(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}
