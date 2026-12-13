import type { Http, HttpRequest, HttpResponse } from "../../src/core/moodle/http";

export function response(body: string, status = 200): HttpResponse {
  return { status, text: body, bytes: new TextEncoder().encode(body).buffer };
}

export function answering(body: string, seen: HttpRequest[] = [], status = 200): Http {
  return (request) => {
    seen.push(request);
    return Promise.resolve(response(body, status));
  };
}

export function form(request: HttpRequest | undefined): URLSearchParams {
  return new URLSearchParams(typeof request?.body === "string" ? request.body : "");
}
