import { describe, expect, it } from "vitest";
import { MoodleClient, publicConfig, requestToken } from "../../src/core/moodle/client";
import { fetchCourses } from "../../src/core/moodle/courses";
import { MoodleError } from "../../src/core/moodle/errors";
import type { Http, HttpRequest } from "../../src/core/moodle/http";
import { parseSite } from "../../src/core/moodle/site";
import { answering, form } from "../stubs/http";
import { bytes } from "../stubs/storage";

const site = parseSite("moodle.example.org/m");

async function failure(run: Promise<unknown>): Promise<MoodleError> {
  const error: unknown = await run.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (error instanceof MoodleError) return error;
  throw new Error("expected a MoodleError");
}

describe("requestToken", () => {
  it("returns the key", async () => {
    const seen: HttpRequest[] = [];
    const http = answering('{"token":"abcd1234"}', seen);
    await expect(requestToken(http, site, "mü ller", "p&ss=1")).resolves.toBe("abcd1234");
    expect(seen[0]?.url).toBe("https://moodle.example.org/m/login/token.php");
    expect(form(seen[0]).get("username")).toBe("mü ller");
    expect(form(seen[0]).get("password")).toBe("p&ss=1");
    expect(form(seen[0]).get("service")).toBe("moodle_mobile_app");
  });

  it("never repeats the password in an error", async () => {
    const http = answering('{"errorcode":"other","error":"bad password hunter2 here"}');
    const error = await failure(requestToken(http, site, "a", "hunter2"));
    expect(error.detail).toBe("bad password ••• here");
  });

  it.each([
    ['{"errorcode":"invalidlogin","error":"x"}', "wrong-login"],
    ['{"errorcode":"enablewsdescription","error":"x"}', "blocked"],
    ['{"errorcode":"constructor","error":"x"}', "moodle"],
    ["<html>proxy</html>", "not-moodle"],
    ["{}", "not-moodle"],
  ])("maps %s", async (body, kind) => {
    expect((await failure(requestToken(answering(body), site, "a", "b"))).kind).toBe(kind);
  });

  it("reports an unreachable server", async () => {
    const http: Http = () => Promise.reject(new Error("ECONNREFUSED"));
    expect((await failure(requestToken(http, site, "a", "b"))).kind).toBe("offline");
  });
});

describe("MoodleClient", () => {
  it("encodes nested arguments the way Moodle reads them", async () => {
    const seen: HttpRequest[] = [];
    const client = new MoodleClient(answering("[]", seen), site, "tok");
    await client.call("fn", { courseids: [3, 4], options: [{ name: "a", value: true }] });
    expect(form(seen[0]).get("courseids[0]")).toBe("3");
    expect(form(seen[0]).get("courseids[1]")).toBe("4");
    expect(form(seen[0]).get("options[0][name]")).toBe("a");
    expect(form(seen[0]).get("options[0][value]")).toBe("1");
    expect(form(seen[0]).get("wstoken")).toBe("tok");
  });

  it("reads who is signed in and what the site allows", async () => {
    const body = '{"userid":7,"sitename":"Uni","functions":[{"name":"mod_assign_save_grade"}]}';
    const info = await new MoodleClient(answering(body), site, "tok").siteInfo();
    expect(info.userId).toBe(7);
    expect(info.siteName).toBe("Uni");
    expect(info.functions.has("mod_assign_save_grade")).toBe(true);
  });

  it("never repeats the key in an error", async () => {
    const body = '{"exception":"x","errorcode":"invalidtoken","message":"token secretkey wrong"}';
    const error = await failure(new MoodleClient(answering(body), site, "secretkey").siteInfo());
    expect(error.kind).toBe("key-invalid");
    expect(error.message).not.toContain("secretkey");
  });

  it("downloads through the web service endpoint with the key", async () => {
    const seen: HttpRequest[] = [];
    const client = new MoodleClient(answering("data", seen), site, "tok");
    await client.download(
      "https://moodle.example.org/m/pluginfile.php/3/a%20b.pdf?forcedownload=1",
    );
    expect(seen[0]?.url).toBe(
      "https://moodle.example.org/m/webservice/pluginfile.php/3/a%20b.pdf?forcedownload=1",
    );
    expect(form(seen[0]).get("token")).toBe("tok");
  });

  it.each([
    "https://evil.example.org/m/pluginfile.php/1/x",
    "https://moodle.example.org.evil.org/m/pluginfile.php/1/x",
    "https://moodle.example.org/other/pluginfile.php/1/x",
    "http://moodle.example.org/m/pluginfile.php/1/x",
  ])("never sends the key to %s", async (url) => {
    const seen: HttpRequest[] = [];
    const client = new MoodleClient(answering("data", seen), site, "tok");
    expect((await failure(client.download(url))).kind).toBe("denied");
    expect(seen).toHaveLength(0);
  });

  it("does not take a refusal for the file", async () => {
    const body = '{"error":"x","errorcode":"invalidtoken"}';
    const client = new MoodleClient(answering(body), site, "tok");
    expect(
      (await failure(client.download("https://moodle.example.org/m/pluginfile.php/1/a"))).kind,
    ).toBe("key-invalid");
  });

  it("uploads several files into one draft area", async () => {
    const seen: HttpRequest[] = [];
    const client = new MoodleClient(answering('[{"itemid":55}]', seen), site, "tok");
    await expect(
      client.upload([
        { filename: 'a "1".md', data: bytes("one") },
        { filename: "b.md", data: bytes("two") },
      ]),
    ).resolves.toBe(55);
    const bodies = seen.map((request) => new TextDecoder().decode(request.body as ArrayBuffer));
    expect(bodies[0]).toContain('name="itemid"\r\n\r\n0\r\n');
    expect(bodies[0]).toContain('filename="a %221%22.md"');
    expect(bodies[1]).toContain('name="itemid"\r\n\r\n55\r\n');
  });

  it("reads courses", async () => {
    const body = '[{"id":3,"fullname":"","shortname":"A","hidden":1},{"fullname":"no id"}]';
    const courses = await fetchCourses(new MoodleClient(answering(body), site, "tok"), 7);
    expect(courses).toEqual([{ id: 3, name: "A", shortName: "A", hidden: true, endDate: 0 }]);
  });
});

describe("publicConfig", () => {
  const config = (extra: string) =>
    `[{"error":false,"data":{"sitename":"Uni","enablewebservices":1,${extra}}}]`;

  it.each([
    [1, "password"],
    [2, "key"],
    [3, "key"],
  ])("reads login type %i", async (type, login) => {
    const http = answering(config(`"enablemobilewebservice":1,"typeoflogin":${type}`));
    await expect(publicConfig(http, site)).resolves.toEqual({
      siteName: "Uni",
      login,
      roots: [],
    });
  });

  it.each([
    [config('"enablemobilewebservice":0'), "blocked"],
    ['[{"error":true,"exception":{"errorcode":"servicenotavailable"}}]', "blocked"],
    ['{"error":"x","errorcode":"sitepolicynotagreed"}', "policy-required"],
    ["[]", "not-moodle"],
  ])("rejects %s", async (body, kind) => {
    expect((await failure(publicConfig(answering(body), site))).kind).toBe(kind);
  });
});
