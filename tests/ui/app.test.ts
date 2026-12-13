import { describe, expect, it } from "vitest";
import { fetchCourses } from "../../src/core/moodle/courses";
import type { Http } from "../../src/core/moodle/http";
import { App } from "../../src/ui/state/app.svelte";
import { host } from "../stubs/host";
import { form, response } from "../stubs/http";
import { memory } from "../stubs/storage";

const moodle: Http = (request) => {
  let text = '{"userid":7,"sitename":"Uni","fullname":"Mika Muster"}';
  if (request.url.includes("service.php")) {
    text =
      '[{"data":{"sitename":"Uni","enablewebservices":1,"enablemobilewebservice":1,"typeoflogin":1}}]';
  } else if (request.url.endsWith("token.php")) {
    text = '{"token":"the-key"}';
  } else if (form(request).get("wsfunction") === "core_enrol_get_users_courses") {
    text = '[{"id":1,"fullname":"Algorithms","shortname":"ALG"}]';
  }
  return Promise.resolve(response(text));
};

const away: Http = () => Promise.reject(new Error("offline"));

async function signedIn(storage = memory(), ui = host()) {
  const app = new App(ui, moodle, storage);
  app.signIn.address = "moodle.example.org";
  await app.signIn.find();
  app.signIn.username = "mika";
  await app.signIn.withPassword("secret");
  return { app, storage, ui };
}

const courses = (app: App) =>
  app.resource("courses", (client, account) => fetchCourses(client, account.userId));

describe("App", () => {
  it("signs in and loads a resource", async () => {
    const { app } = await signedIn();
    await courses(app).ensure();
    expect(app.account?.fullName).toBe("Mika Muster");
    expect(courses(app).value?.map((course) => course.name)).toEqual(["Algorithms"]);
  });

  it("shows the cached value at once and keeps it while Moodle is away", async () => {
    const { app, storage, ui } = await signedIn();
    await courses(app).ensure();
    const later = new App(ui, away, storage);
    await courses(later).ensure(-1);
    expect(courses(later).value?.map((course) => course.name)).toEqual(["Algorithms"]);
    expect(courses(later).error).toContain("cannot be reached");
    expect(courses(later).busy).toBe(false);
  });

  it("removes the cache on sign out", async () => {
    const { app, ui } = await signedIn();
    await courses(app).ensure();
    await app.signOut();
    expect(ui.files.get("cache.json")?.text).toBeNull();
    expect(app.current()).toBeNull();
  });

  it("returns to sign in when the key has expired", async () => {
    const { storage, ui } = await signedIn();
    const expired: Http = () =>
      Promise.resolve(response('{"exception":"x","errorcode":"invalidtoken"}'));
    const app = new App(ui, expired, storage);
    await courses(app).refresh();
    expect(app.account).toBeNull();
    expect(app.signIn.error).toContain("expired");
  });

  it("stays signed out when signing in is cancelled", async () => {
    const storage = memory();
    const app = new App(host(), moodle, storage);
    app.signIn.address = "moodle.example.org";
    await app.signIn.find();
    const signingIn = app.signIn.withPassword("secret");
    app.signIn.cancel();
    await signingIn;
    expect(app.account).toBeNull();
    expect(storage.secretValue).toBe("");
    expect(app.signIn.busy).toBe(false);
  });

  it("tells the user when something unexpected breaks", async () => {
    const storage = memory();
    storage.save = () => Promise.reject(new Error("disk full"));
    const app = new App(host(), moodle, storage, () => undefined);
    app.signIn.address = "moodle.example.org";
    await app.signIn.find();
    expect(app.signIn.error).toBe("Something went wrong. Try again.");
  });
});
