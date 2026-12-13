import { requestUrl } from "obsidian";
import type { Http } from "../core/moodle/http";

const TIMEOUT_MS = 30_000;
const TRANSFER_TIMEOUT_MS = 300_000;

/** Moodle requests through Obsidian, which is free of CORS on every platform. */
export const obsidianHttp: Http = async ({ url, body, contentType }) => {
  const transfer = body instanceof ArrayBuffer || /pluginfile\.php/.test(url);
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(
      () => reject(new Error("timeout")),
      transfer ? TRANSFER_TIMEOUT_MS : TIMEOUT_MS,
    );
  });
  try {
    const response = await Promise.race([
      requestUrl({
        url,
        method: body === undefined ? "GET" : "POST",
        ...(body === undefined ? {} : { body }),
        ...(contentType === undefined ? {} : { contentType }),
        throw: false,
      }),
      timeout,
    ]);
    return {
      status: response.status,
      get text() {
        return response.text;
      },
      get bytes() {
        return response.arrayBuffer;
      },
    };
  } finally {
    window.clearTimeout(timer);
  }
};
