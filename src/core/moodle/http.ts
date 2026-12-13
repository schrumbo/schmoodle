/** One request; `body` makes it a POST. */
export interface HttpRequest {
  readonly url: string;
  readonly body?: string | ArrayBuffer;
  readonly contentType?: string;
}

/** What came back, whatever the status. */
export interface HttpResponse {
  readonly status: number;
  readonly text: string;
  readonly bytes: ArrayBuffer;
}

/** Sends a request; rejects only when the server could not be reached. */
export type Http = (request: HttpRequest) => Promise<HttpResponse>;
