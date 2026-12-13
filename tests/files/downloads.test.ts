import { describe, expect, it } from "vitest";
import { courseItems } from "../../src/core/files/course";
import type { Http } from "../../src/core/moodle/http";
import {
  contentsResource,
  courseFiles,
  coursesResource,
} from "../../src/ui/courses/downloads.svelte";
import { storeFiles, type MoodleFile } from "../../src/ui/courses/store-files";
import { App } from "../../src/ui/state/app.svelte";
import { host } from "../stubs/host";
import { response } from "../stubs/http";
import { memory } from "../stubs/storage";
import { disk } from "./vault";

const SITE = "https://moodle.example.org";
const url = (name: string) => `${SITE}/pluginfile.php/1/mod_folder/content/0/${name}`;
const listed = (name: string, size = 3, modified = 100) => ({
  type: "file",
  filename: name,
  filepath: "/",
  filesize: size,
  timemodified: modified,
  fileurl: url(name),
  mimetype: "application/pdf",
});

function server() {
  const state = {
    files: [listed("a.pdf"), listed("b.pdf"), listed("c.pdf")],
    bodies: {} as Record<string, string>,
    broken: new Set<string>(),
    asked: [] as string[],
    held: null as Promise<void> | null,
    expired: false,
  };
  const http: Http = async (request) => {
    if (request.url.includes("service.php")) {
      return response(
        '[{"data":{"sitename":"Uni","enablewebservices":1,"enablemobilewebservice":1,"typeoflogin":1}}]',
      );
    }
    if (request.url.endsWith("token.php")) return response('{"token":"the-key"}');
    if (request.url.includes("pluginfile.php")) {
      const name = request.url.split("/").at(-1) ?? "";
      state.asked.push(name);
      await state.held;
      if (state.expired) return response('{"error":"x","errorcode":"invalidtoken"}');
      if (state.broken.has(name)) return response("", 500);
      return response(state.bodies[name] ?? "one");
    }
    const body = typeof request.body === "string" ? request.body : "";
    if (body.includes("core_enrol_get_users_courses")) {
      return response('[{"id":5,"fullname":"Algorithms","shortname":"ALG"}]');
    }
    if (body.includes("core_course_get_contents")) {
      const modules = [{ id: 9, modname: "folder", name: "Sheets", contents: state.files }];
      return response(JSON.stringify([{ id: 2, name: "Week 1", modules }]));
    }
    return response('{"userid":7,"sitename":"Uni","fullname":"Mika Muster"}');
  };
  return { state, http };
}

async function setup() {
  const moodle = server();
  const device = disk();
  const ui = host();
  Object.assign(ui.vault, device.vault);
  const app = new App(ui, moodle.http, memory(), () => undefined);
  app.signIn.address = SITE;
  await app.signIn.find();
  app.signIn.username = "mika";
  await app.signIn.withPassword("secret");
  const files = courseFiles(app);
  const items = async () => {
    const contents = contentsResource(app, 5);
    const courses = coursesResource(app);
    await courses.refresh();
    await contents.refresh();
    return courseItems("Schmoodle", courses.value![0]!, contents.value!);
  };
  return { app, moodle: moodle.state, device, ui, files, items };
}

const DIR = "Schmoodle/Algorithms/Week 1/Sheets";
const until = async (done: () => boolean) => {
  for (let turn = 0; turn < 200 && !done(); turn += 1) await new Promise((r) => setTimeout(r, 1));
  expect(done()).toBe(true);
};

describe("a download run", () => {
  it("goes on after a failure and retries only what failed", async () => {
    const { moodle, device, files, items } = await setup();
    moodle.broken.add("b.pdf");
    await files.download(5, await items());
    expect(files.jobs[5]).toMatchObject({ total: 3, done: 2, running: false });
    expect(files.jobs[5]?.failed.map((item) => item.name)).toEqual(["b.pdf"]);
    expect(Object.values(files.errors)).toHaveLength(1);
    expect(device.paths()).toEqual([`${DIR}/a.pdf`, `${DIR}/c.pdf`]);
    moodle.broken.clear();
    moodle.asked.length = 0;
    await files.retry(5);
    expect(moodle.asked).toEqual(["b.pdf"]);
    expect(files.jobs[5]).toMatchObject({ total: 1, done: 1, failed: [] });
    expect(files.errors).toEqual({});
  });

  it("writes nothing after it was cancelled", async () => {
    const { moodle, device, files, items } = await setup();
    const list = await items();
    let release = () => {};
    moodle.held = new Promise((resolve) => (release = resolve));
    const run = files.download(5, list);
    await until(() => moodle.asked.length === 3);
    files.stop(5);
    release();
    await run;
    expect(device.paths()).toEqual([]);
    expect(files.jobs[5]).toMatchObject({ running: false, stopped: true, done: 0 });
    expect(files.queued.size).toBe(0);
  });

  it("fetches a file once when asked twice", async () => {
    const { moodle, device, files, items } = await setup();
    const [first] = await items();
    await Promise.all([files.fetch(first!), files.fetch(first!)]);
    expect(moodle.asked).toEqual(["a.pdf"]);
    expect(device.paths()).toEqual([`${DIR}/a.pdf`]);
  });

  it("does not take a cut off file for the new version", async () => {
    const { moodle, device, files, items } = await setup();
    await files.download(5, await items());
    moodle.files = [listed("a.pdf", 9, 200)];
    moodle.bodies["a.pdf"] = "half";
    await files.download(5, await items());
    expect(files.jobs[5]?.failed).toHaveLength(1);
    expect(device.content(`${DIR}/a.pdf`)).toBe("one");
  });

  it("writes nothing for an account that signed out meanwhile", async () => {
    const { app, moodle, device, files, items } = await setup();
    const list = await items();
    let release = () => {};
    moodle.held = new Promise((resolve) => (release = resolve));
    const run = files.download(5, list);
    await until(() => moodle.asked.length === 3);
    await app.signOut();
    release();
    await run;
    expect(device.paths()).toEqual([]);
  });

  it("signs out when the key has expired", async () => {
    const { app, moodle, files, items } = await setup();
    const list = await items();
    moodle.expired = true;
    await files.download(5, list);
    expect(app.account).toBeNull();
  });
});

describe("keep in vault", () => {
  it("downloads new and updated files on refresh, but not large or deleted ones", async () => {
    const { device, moodle, files, items } = await setup();
    moodle.files = [listed("a.pdf"), listed("big.pdf", 200_000_000)];
    await files.keep(5, true, await items());
    expect(device.paths()).toEqual([`${DIR}/a.pdf`]);
    device.delete(`${DIR}/a.pdf`);
    moodle.files = [listed("a.pdf"), listed("new.pdf")];
    moodle.asked.length = 0;
    await items();
    await until(() => device.paths().includes(`${DIR}/new.pdf`));
    expect(moodle.asked).toEqual(["new.pdf"]);
  });

  it("downloads nothing for a course that is not kept", async () => {
    const { moodle, items } = await setup();
    await items();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(moodle.asked).toEqual([]);
  });
});

describe("storeFiles", () => {
  const submission = (change: Partial<MoodleFile> = {}): MoodleFile => ({
    key: "7/report.pdf",
    name: "report.pdf",
    url: url("report.pdf"),
    size: 3,
    modified: 100,
    type: "application/pdf",
    ...change,
  });
  const folder = "Schmoodle/Algorithms/Sheet 1: Sorting/Mika";
  const path = "Schmoodle/Algorithms/Sheet 1 - Sorting/Mika/report.pdf";

  it("stores under the folder, safely named, and downloads only once", async () => {
    const { app, moodle, device } = await setup();
    const files = [submission(), submission({ key: "7/src/a.pdf", folders: ["src"] })];
    const first = await storeFiles(app, folder, files);
    expect(first.map((file) => file.outcome)).toEqual(["saved", "saved"]);
    expect(first[0]?.path).toBe(path);
    expect(device.paths()).toContain("Schmoodle/Algorithms/Sheet 1 - Sorting/Mika/src/report.pdf");
    moodle.asked.length = 0;
    const second = await storeFiles(app, folder, files);
    expect(second.map((file) => file.outcome)).toEqual(["present", "present"]);
    expect(moodle.asked).toEqual([]);
  });

  it("keeps what the user wrote into a file", async () => {
    const { app, moodle, device } = await setup();
    await storeFiles(app, folder, [submission()]);
    device.write(path, "my feedback");
    moodle.bodies["report.pdf"] = "two";
    const [saved] = await storeFiles(app, folder, [submission({ modified: 200 })]);
    expect(saved?.outcome).toBe("saved");
    expect(saved?.path).not.toBe(path);
    expect(device.content(path)).toBe("my feedback");
  });

  it("brings a deleted file back only when asked to", async () => {
    const { app, device } = await setup();
    await storeFiles(app, folder, [submission()]);
    device.delete(path);
    const [skipped] = await storeFiles(app, folder, [submission()]);
    expect(skipped?.outcome).toBe("skipped");
    expect(device.paths()).toEqual([]);
    const [restored] = await storeFiles(app, folder, [submission()], { restore: true });
    expect(restored).toMatchObject({ outcome: "saved", path });
  });

  it("reports each failure and counts progress", async () => {
    const { app, moodle } = await setup();
    moodle.broken.add("report.pdf");
    const seen: number[] = [];
    const [failed] = await storeFiles(app, folder, [submission()], {
      progress: (done) => seen.push(done),
    });
    expect(failed).toMatchObject({ outcome: "failed", path: "" });
    expect(failed?.error).toContain("HTTP 500");
    expect(seen).toEqual([1]);
  });
});
