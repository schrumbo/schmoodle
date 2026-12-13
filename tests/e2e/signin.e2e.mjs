import assert from "node:assert/strict";
import { instance, MOODLE, PASSWORD } from "./lib.mjs";

const moodle = instance("signin");
const { app, evaluate, run } = moodle;
const FOCUSED = "document.activeElement";

moodle.start();
try {
  const openNote = (where) =>
    run(`app.workspace.getLeaf(${where}).openFile(app.vault.getFileByPath('Note.md'))`);
  run("app.vault.create('Note.md', '')");
  openNote(false);
  app("command", "schmoodle:open");
  app("wait", "input[inputmode=url]");
  openNote("'split'");
  app("click", ".workspace-leaf.mod-active .cm-content");
  app("command", "schmoodle:open");
  assert.ok(
    evaluate(`Boolean(${FOCUSED}?.closest(".schmoodle"))`),
    "opening from a note moves the keyboard into the view",
  );

  moodle.replace("input[inputmode=url]", MOODLE);
  app("key", "Enter");
  app("wait", "input[autocomplete=username]");
  app("type", "teacher");
  app("key", "Tab");
  app("type", "wrong");
  app("key", "Enter");
  app("wait", ".schmoodle-error:not(:empty)");
  moodle.replace("input[autocomplete=current-password]", PASSWORD);
  app("key", "Enter");
  app("wait", ".schmoodle-tabs");
  assert.ok(!moodle.stored().includes(PASSWORD), "password is not stored");

  const answer = await fetch(`${MOODLE}/login/token.php`, {
    method: "POST",
    body: new URLSearchParams({
      username: "student2",
      password: PASSWORD,
      service: "moodle_mobile_app",
    }),
  });
  const { token } = await answer.json();

  app("command", "schmoodle:sign-out");
  app("wait", "input[inputmode=url]");
  app("key", "Enter");
  app("wait", "input[autocomplete=username]");
  app("click", "text:Sign in with your school login instead");
  app("click", "text:Window not working? Paste a link instead");
  app("wait", "input[autocomplete=off]");
  app("type", token);
  app("key", "Enter");
  app("wait", ".schmoodle-tabs");
  assert.ok(!moodle.stored().includes(token), "key is not in the vault");

  app("command", "schmoodle:sign-out");
  app("wait", "input[inputmode=url]");
  app("key", "Enter");
  app("wait", "input[autocomplete=username]");
  app("click", "text:Sign in with your school login instead");
  app("click", ".schmoodle-card button[type=submit]");
  app("-w", "Log in", "wait", "#username");
  app("-w", "Log in", "click", "text:Lost password?");
  app("-w", "Forgotten", "eval", "(history.back(), null)");
  app("-w", "Log in", "wait", "#username");
  app("-w", "Log in", "click", "#username");
  app("-w", "Log in", "type", "student3");
  app("-w", "Log in", "click", "#password");
  app("-w", "Log in", "type", PASSWORD);
  app("-w", "Log in", "key", "Enter");
  app("wait", ".schmoodle-tabs");

  run("app.plugins.disablePlugin('schmoodle').then(() => app.plugins.enablePlugin('schmoodle'))");
  app("command", "schmoodle:open");
  app("wait", ".schmoodle-tabs");

  app("command", "schmoodle:sign-out");
  app("wait", "input[inputmode=url]");
  moodle.noErrors();
  console.log("sign in: green");
} finally {
  moodle.stop();
}
