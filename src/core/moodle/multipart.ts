/** A file to send along with a form. */
export interface FilePart {
  readonly field: string;
  readonly filename: string;
  readonly data: ArrayBuffer;
}

/** A `multipart/form-data` body. `boundary` must not occur in the data. */
export function encodeMultipart(
  fields: Readonly<Record<string, string>>,
  files: readonly FilePart[],
  boundary: string,
): { body: ArrayBuffer; contentType: string } {
  const encoder = new TextEncoder();
  const quoted = (value: string) =>
    value.replace(/\r|\n/g, " ").replace(/"/g, "%22").replace(/\\/g, "%5C");
  const chunks: Uint8Array[] = [];
  const add = (chunk: string) => chunks.push(encoder.encode(chunk));
  for (const [name, value] of Object.entries(fields)) {
    add(`--${boundary}\r\nContent-Disposition: form-data; name="${quoted(name)}"\r\n\r\n`);
    add(`${value}\r\n`);
  }
  for (const file of files) {
    add(
      `--${boundary}\r\nContent-Disposition: form-data; name="${quoted(file.field)}"; ` +
        `filename="${quoted(file.filename)}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    );
    chunks.push(new Uint8Array(file.data));
    add("\r\n");
  }
  add(`--${boundary}--\r\n`);
  const body = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.length;
  }
  return { body: body.buffer, contentType: `multipart/form-data; boundary=${boundary}` };
}
