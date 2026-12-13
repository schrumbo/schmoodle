import { describe, expect, it } from "vitest";
import type { Http } from "../../src/core/moodle/http";
import { assignmentsOf } from "../../src/ui/assignment/state.svelte";
import { App } from "../../src/ui/state/app.svelte";
import { host } from "../stubs/host";
import { response } from "../stubs/http";
import { memory } from "../stubs/storage";
import { assignment } from "./fake";

const sheet = {
  name: "Blatt.pdf",
  path: "/",
  size: 6,
  url: "https://moodle.example.org/webservice/pluginfile.php/3/mod_assign/introattachment/0/Blatt.pdf",
  modified: 100,
};

const moodle: Http = ({ url }) => {
  if (url.includes("pluginfile.php")) return Promise.resolve(response("sheets"));
  if (url.includes("service.php")) {
    return Promise.resolve(
      response(
        '[{"data":{"sitename":"Uni","enablewebservices":1,"enablemobilewebservice":1,"typeoflogin":1}}]',
      ),
    );
  }
  return Promise.resolve(
    response(
      url.endsWith("token.php")
        ? '{"token":"the-key"}'
        : '{"userid":7,"sitename":"Uni","fullname":"Mika"}',
    ),
  );
};

async function signedIn() {
  const ui = host();
  const app = new App(ui, moodle, memory());
  app.signIn.address = "moodle.example.org";
  await app.signIn.find();
  app.signIn.username = "mika";
  await app.signIn.withPassword("secret");
  return { app, ui };
}

const task = { ...assignment(), courseName: "Algorithmen I", name: "Blatt 1: a/b" };
const PATH = "Schmoodle/Algorithmen I/Blatt 1 - a-b/Blatt.pdf";

describe("keeping an assignment file", () => {
  it("puts it under course and assignment and opens it", async () => {
    const { app, ui } = await signedIn();
    await assignmentsOf(app).keep(task, sheet);
    expect([...ui.vault.files.keys()]).toEqual([PATH]);
    expect(ui.opened).toEqual([PATH]);
  });

  it("never touches what the user made of it, and brings it back once deleted", async () => {
    const { app, ui } = await signedIn();
    await assignmentsOf(app).keep(task, sheet);
    ui.vault.files.set(PATH, "my notes on it");
    await assignmentsOf(app).keep(task, sheet);
    expect(ui.vault.files.get(PATH)).toBe("my notes on it");
    ui.vault.files.delete(PATH);
    await assignmentsOf(app).keep(task, sheet);
    expect(ui.vault.files.has(PATH)).toBe(true);
  });
});
