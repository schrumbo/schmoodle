import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const MOODLE = "http://localhost:8790";
export const PASSWORD = "Test-1234!";
const DRIVER = fileURLToPath(new URL("../../.claude/tools/app.mjs", import.meta.url));
const SELECT_ALL = process.platform === "darwin" ? "Meta+A" : "Control+A";

export function instance(name) {
  const id = `${name}-${process.pid}`;
  const app = (...args) =>
    execFileSync(process.execPath, [DRIVER, "-i", id, ...args], { encoding: "utf8" });
  const evaluate = (script) => JSON.parse(app("eval", script));
  const run = (script) => app("eval", `Promise.resolve(${script}).then(() => null)`);
  let vault = "";

  return {
    app,
    evaluate,
    run,
    start() {
      vault = app("start")
        .match(/vault (.+)$/m)[1]
        .trim();
      return vault;
    },
    stop: () => app("stop"),
    file: (path) => readFileSync(join(vault, path), "utf8"),
    stored: () => readFileSync(join(vault, ".obsidian/plugins/schmoodle/data.json"), "utf8"),
    replace(target, text) {
      app("click", target);
      app("key", SELECT_ALL);
      app("type", text);
    },
    signIn(username) {
      app("command", "schmoodle:open");
      app("wait", "input[inputmode=url]");
      this.replace("input[inputmode=url]", MOODLE);
      app("key", "Enter");
      app("wait", "input[autocomplete=username]");
      this.replace("input[autocomplete=username]", username);
      app("key", "Tab");
      app("type", PASSWORD);
      app("key", "Enter");
      app("wait", ".schmoodle-tabs");
    },
    goTo(tab) {
      app("click", `.schmoodle-tabs [data-tab=${tab}]`);
    },
    noErrors() {
      assert.equal(app("errors").trim(), "no errors");
    },
  };
}
