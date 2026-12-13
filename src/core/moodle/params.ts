/** A web service argument; nesting becomes Moodle's bracket notation. */
export type Param =
  string | number | boolean | readonly Param[] | { readonly [key: string]: Param };

/** Named web service arguments. */
export type Params = Readonly<Record<string, Param>>;

function append(form: URLSearchParams, name: string, value: Param): void {
  if (typeof value === "boolean") {
    form.append(name, value ? "1" : "0");
  } else if (typeof value === "string" || typeof value === "number") {
    form.append(name, String(value));
  } else {
    for (const [key, item] of Object.entries(value)) append(form, `${name}[${key}]`, item);
  }
}

/** `params` as an `application/x-www-form-urlencoded` body. */
export function encodeForm(params: Params): string {
  const form = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) append(form, name, value);
  return form.toString();
}
