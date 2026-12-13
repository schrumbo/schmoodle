import { errorFromCode, MoodleError } from "./errors";
import type { Http, HttpRequest, HttpResponse } from "./http";
import { encodeMultipart } from "./multipart";
import { encodeForm, type Params } from "./params";
import { flag, list, number, record, text } from "./parse";
import type { Site } from "./site";

const SERVICE = "moodle_mobile_app";
const FORM = "application/x-www-form-urlencoded";

/** The signed-in user as Moodle names them. */
export interface SiteInfo {
  readonly userId: number;
  readonly siteName: string;
  readonly fullName: string;
  readonly functions: ReadonlySet<string>;
}

/** A file to put into the user's draft area. */
export interface Upload {
  readonly filename: string;
  /** Folder inside the draft area, e.g. `/notes/`; `/` if left out. */
  readonly filepath?: string;
  readonly data: ArrayBuffer;
}

async function transport(http: Http, request: HttpRequest): Promise<HttpResponse> {
  try {
    return await http(request);
  } catch {
    throw new MoodleError("offline");
  }
}

function failureIn(value: unknown, secrets: readonly string[]): MoodleError | null {
  const answer = record(value);
  if (!("exception" in answer) && !("errorcode" in answer)) return null;
  const message = text(answer["message"]) || text(answer["error"]);
  return errorFromCode(text(answer["errorcode"]), message, secrets);
}

async function json(
  http: Http,
  request: HttpRequest,
  secrets: readonly string[],
): Promise<unknown> {
  const response = await transport(http, request);
  let value: unknown;
  try {
    value = JSON.parse(response.text) as unknown;
  } catch {
    throw new MoodleError("not-moodle");
  }
  const failure = failureIn(value, secrets);
  if (failure) throw failure;
  return value;
}

/** The key for `username`. The password goes to Moodle once and is kept nowhere. */
export async function requestToken(
  http: Http,
  site: Site,
  username: string,
  password: string,
): Promise<string> {
  const value = await json(
    http,
    {
      url: `${site.address}/login/token.php`,
      body: encodeForm({ username, password, service: SERVICE }),
      contentType: FORM,
    },
    [password],
  );
  const token = text(record(value)["token"]);
  if (!token) throw new MoodleError("not-moodle");
  return token;
}

/** How a site signs people in: with a password here, or in the browser. */
export interface PublicConfig {
  readonly siteName: string;
  readonly login: "password" | "key";
  /** The addresses the site calls itself, which its sign-in links are tied to. */
  readonly roots: readonly string[];
}

/** What `site` says about itself before anyone is signed in. */
export async function publicConfig(http: Http, site: Site): Promise<PublicConfig> {
  const method = "tool_mobile_get_public_config";
  const value = await json(
    http,
    {
      url: `${site.address}/lib/ajax/service.php?info=${method}`,
      body: JSON.stringify([{ index: 0, methodname: method, args: {} }]),
      contentType: "application/json",
    },
    [],
  );
  const answer = record(Array.isArray(value) ? value[0] : value);
  if (!("data" in answer)) {
    throw failureIn(answer["exception"], []) ?? new MoodleError("not-moodle");
  }
  const data = record(answer["data"]);
  if (!flag(data["enablewebservices"]) || !flag(data["enablemobilewebservice"])) {
    throw new MoodleError("blocked");
  }
  return {
    siteName: text(data["sitename"]),
    login: number(data["typeoflogin"]) === 1 ? "password" : "key",
    roots: [text(data["wwwroot"]), text(data["httpswwwroot"])].filter(Boolean),
  };
}

/** Calls web service functions and moves files as the owner of `token`. */
export class MoodleClient {
  constructor(
    private readonly http: Http,
    readonly site: Site,
    private readonly token: string,
  ) {}

  /** Moodle's answer to `wsfunction`, still unchecked. */
  call(wsfunction: string, params: Params = {}): Promise<unknown> {
    return json(
      this.http,
      {
        url: `${this.site.address}/webservice/rest/server.php`,
        body: encodeForm({
          ...params,
          wstoken: this.token,
          wsfunction,
          moodlewsrestformat: "json",
        }),
        contentType: FORM,
      },
      [this.token],
    );
  }

  async siteInfo(): Promise<SiteInfo> {
    const answer = record(await this.call("core_webservice_get_site_info"));
    const userId = number(answer["userid"]);
    if (userId <= 0) throw new MoodleError("not-moodle");
    return {
      userId,
      siteName: text(answer["sitename"]),
      fullName: text(answer["fullname"]),
      functions: new Set(
        list(answer["functions"])
          .map((entry) => text(record(entry)["name"]))
          .filter(Boolean),
      ),
    };
  }

  /**
   * The content of a file Moodle listed. The key is only ever sent to this Moodle, in the body:
   * a GET would be answered from the HTTP cache for hours after the file changed.
   */
  async download(fileUrl: string): Promise<ArrayBuffer> {
    const response = await transport(this.http, {
      url: this.fileAddress(fileUrl),
      body: encodeForm({ token: this.token }),
      contentType: FORM,
    });
    if (response.status === 404) throw new MoodleError("gone");
    if (response.status === 403) throw new MoodleError("denied");
    if (response.status !== 200) throw new MoodleError("moodle", `HTTP ${response.status}`);
    this.throwIfRefused(response);
    return response.bytes;
  }

  /** Puts `files` into one new draft area and returns its item id. */
  async upload(files: readonly Upload[]): Promise<number> {
    let itemId = 0;
    for (const file of files) {
      const boundary = `schmoodle${Math.random().toString(36).slice(2)}`;
      const { body, contentType } = encodeMultipart(
        {
          token: this.token,
          filearea: "draft",
          itemid: String(itemId),
          filepath: file.filepath ?? "/",
        },
        [{ field: "file_1", filename: file.filename, data: file.data }],
        boundary,
      );
      const value = await json(
        this.http,
        { url: `${this.site.address}/webservice/upload.php`, body, contentType },
        [this.token],
      );
      const stored = record(list(value)[0]);
      if (!number(stored["itemid"])) {
        throw failureIn(stored, [this.token]) ?? new MoodleError("moodle", text(stored["error"]));
      }
      itemId = number(stored["itemid"]);
    }
    return itemId;
  }

  /** An unused draft area, for saving "no files". */
  async emptyDraft(): Promise<number> {
    const answer = record(await this.call("core_files_get_unused_draft_itemid"));
    const itemId = number(answer["itemid"]);
    if (!itemId) throw new MoodleError("not-moodle");
    return itemId;
  }

  private fileAddress(fileUrl: string): string {
    const base = new URL(`${this.site.address}/`);
    let url: URL;
    try {
      url = new URL(fileUrl, base);
    } catch {
      throw new MoodleError("gone");
    }
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
      throw new MoodleError("denied");
    }
    const rest = url.pathname.slice(base.pathname.length);
    if (rest.startsWith("pluginfile.php")) url.pathname = `${base.pathname}webservice/${rest}`;
    return url.href;
  }

  private throwIfRefused(response: HttpResponse): void {
    if (response.bytes.byteLength > 4096 || !response.text.startsWith('{"error')) return;
    let value: unknown;
    try {
      value = JSON.parse(response.text) as unknown;
    } catch {
      return;
    }
    const failure = failureIn(value, [this.token]);
    if (failure) throw failure;
  }
}
