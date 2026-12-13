import assert from "node:assert/strict";
import { instance } from "./lib.mjs";

const moodle = instance("commands");
const { app, evaluate } = moodle;
const currentTab = () =>
  evaluate("document.querySelector('.schmoodle-tabs [aria-current=page]')?.dataset.tab ?? null");

moodle.start();
try {
  moodle.signIn("teacher");
  app("command", "schmoodle:show-courses");
  app("wait", ".schmoodle-tabs [data-tab=courses][aria-current=page]");
  app("command", "schmoodle:show-grading");
  app("wait", ".schmoodle-tabs [data-tab=grading][aria-current=page]");
  app("command", "schmoodle:show-news");
  app("wait", ".schmoodle-tabs [data-tab=news][aria-current=page]");
  app("command", "schmoodle:new-announcement");
  app("wait", ".schmoodle-page textarea");
  assert.equal(currentTab(), "news");
  app("command", "schmoodle:show-today");
  app("wait", ".schmoodle-tabs [data-tab=today][aria-current=page]");
  app("command", "schmoodle:sign-out");
  app("wait", "input[inputmode=url]");
  moodle.noErrors();
  console.log("commands: green");
} finally {
  moodle.stop();
}
