import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { instance, MOODLE, PASSWORD } from "./lib.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CONFIRM = ".modal .mod-cta";
const GRADE = ".schmoodle-grader-grade input";
const COMMENT = ".schmoodle-grader-form textarea";
const PUBLISH = ".schmoodle-grader-publish:not([disabled])";
const DATA = ".obsidian/plugins/schmoodle/grading.json";
const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function moodleAs(username) {
  const post = async (path, body) => {
    const answer = await fetch(`${MOODLE}${path}`, {
      method: "POST",
      headers: { Connection: "close" },
      body: new URLSearchParams(body),
    });
    const value = await answer.json();
    assert.ok(!value?.exception && !value?.error, JSON.stringify(value));
    return value;
  };
  const { token } = await post("/login/token.php", {
    username,
    password: PASSWORD,
    service: "moodle_mobile_app",
  });
  return (wsfunction, params = {}) =>
    post("/webservice/rest/server.php", {
      wstoken: token,
      wsfunction,
      moodlewsrestformat: "json",
      ...params,
    });
}

execFileSync("sh", ["dev/moodle/moodle.sh", "seed", "dev/moodle/seed.d/grading.php"], {
  cwd: ROOT,
});
const teacher = await moodleAs("grader");
const { courses } = await teacher("mod_assign_get_assignments");
const course = courses.find((each) => each.shortname === "GRD1");
const assignment = (name) => course.assignments.find((each) => each.name === name);
const essay = assignment("Essay");
const people = await teacher("mod_assign_list_participants", {
  assignid: essay.id,
  groupid: 0,
  filter: "",
});
const idOf = (name) => people.find((each) => each.fullname.startsWith(name)).id;
const [anna, ben] = [idOf("Anna"), idOf("Ben")];
const status = (userid, assignid = essay.id) =>
  teacher("mod_assign_get_submission_status", { assignid, userid, moodlewssettingraw: 1 });
const grade = async (userid) => Number((await status(userid)).feedback?.grade?.grade ?? -1);
const comment = async (userid) =>
  (await status(userid)).feedback.plugins.find((each) => each.type === "comments").editorfields[0]
    .text;

const moodle = instance("grading");
const { app, evaluate, run } = moodle;

const seen = (selector) => `!!document.querySelector(${JSON.stringify(selector)})`;
const textOf = (selector) =>
  evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`);
const waitText = (selector, part) => {
  for (let tries = 0; tries < 60; tries += 1) {
    if (textOf(selector).includes(part)) return;
    app("eval", "new Promise((done) => setTimeout(done, 250))");
  }
  assert.fail(`${selector} never showed ${part}: ${textOf(selector)}`);
};
const waitGone = (selector) => {
  for (let tries = 0; tries < 60; tries += 1) {
    if (!evaluate(seen(selector))) return;
    app("eval", "new Promise((done) => setTimeout(done, 250))");
  }
  assert.fail(`${selector} stayed`);
};
const open = (name) => {
  moodle.goTo("grading");
  app("wait", `[data-assignment="${assignment(name).id}"]`);
  app("click", `[data-assignment="${assignment(name).id}"]`);
  app("wait", ".schmoodle-grader-form");
};
const shows = (name) => waitText(".schmoodle-grader-head h3", name);
const personRow = (id) => `[data-user="${id}"]`;

try {
  const vault = moodle.start();
  moodle.signIn("grader");
  app("wait", ".schmoodle-tabs [data-tab=grading]");

  open("Essay");
  waitText(".schmoodle-header h2", "Essay");
  app("click", personRow(anna));
  shows("Anna");
  app("key", "j");
  shows("Ben");
  app("key", "ArrowUp");
  shows("Anna");
  app("wait", GRADE);
  app("click", GRADE);
  app("type", "17,5");
  app("click", COMMENT);
  app("type", "Sehr **klar** erklärt.");
  app("key", `${MOD}+Enter`);
  shows("Ben");
  app("wait", `${GRADE}:focus`);
  app("type", "12");
  assert.equal(await grade(anna), -1, "a draft is not published");
  assert.match(moodle.file(DATA), /17,5/);
  assert.equal(evaluate(`document.querySelectorAll(".schmoodle-grader-publish").length`), 1);

  app("click", ".schmoodle-grading-publish-all");
  app("wait", ".modal");
  const question = textOf(".modal");
  const spoken = question.replace("17.5", "17,5");
  for (const part of [
    "Bewertungslabor",
    "Essay",
    "Anna Albers",
    "17,5 / 20",
    "Ben Brandt",
    "12 / 20",
  ]) {
    assert.ok(spoken.includes(part), `the question names ${part}: ${question}`);
  }
  app("click", CONFIRM);
  waitGone(".schmoodle-grading-publish-all");
  for (let tries = 0; tries < 40 && (await grade(ben)) !== 12; tries += 1) {
    app("eval", "new Promise((done) => setTimeout(done, 250))");
  }
  assert.equal(await grade(anna), 17.5);
  assert.equal(await grade(ben), 12);
  assert.match(await comment(anna), /<strong[^>]*>klar<\/strong>/);

  app("click", ".schmoodle-segments input[value=all]");
  app("click", personRow(anna));
  shows("Anna");
  app("wait", GRADE);
  moodle.replace(GRADE, "15");
  await teacher("mod_assign_save_grade", {
    assignmentid: essay.id,
    userid: anna,
    grade: 11,
    attemptnumber: -1,
    addattempt: 0,
    workflowstate: "",
    applytoall: 0,
    "plugindata[assignfeedbackcomments_editor][text]": "<p>Aus dem Browser</p>",
    "plugindata[assignfeedbackcomments_editor][format]": 1,
  });
  app("click", PUBLISH);
  app("click", CONFIRM);
  app("wait", ".schmoodle-grader-conflict");
  assert.match(textOf(".schmoodle-grader-conflict"), /15.*11 \/ 20.*Aus dem Browser/s);
  assert.equal(await grade(anna), 11, "a conflict writes nothing");
  app("click", ".schmoodle-grader-conflict .mod-cta");
  app("wait", ".modal");
  app("click", CONFIRM);
  waitGone(".schmoodle-grader-publish");
  assert.equal(await grade(anna), 15);
  assert.match(await comment(anna), /Aus dem Browser/);

  app("click", ".schmoodle-grader section .schmoodle-row");
  app("wait", ".modal");
  assert.match(textOf(".modal"), /personal data/i);
  app("click", CONFIRM);
  const copies = join(vault, "Schmoodle/Bewertungslabor/Submissions");
  const essayFolder = () =>
    existsSync(copies) ? readdirSync(copies).find((name) => /^Essay \(\d+\)$/.test(name)) : "";
  for (let tries = 0; tries < 40 && !essayFolder(); tries += 1) {
    app("eval", "new Promise((done) => setTimeout(done, 250))");
  }
  const submissions = join(copies, essayFolder());
  const file = join(submissions, `Anna Albers (${anna})`, "essay.md");
  for (let tries = 0; tries < 40 && !existsSync(file); tries += 1) {
    app("eval", "new Promise((done) => setTimeout(done, 250))");
  }
  assert.ok(existsSync(file), "the submission file is in the vault");
  app("command", "schmoodle:open");
  open("Essay");
  app("click", "[data-action=download-all]");
  for (let tries = 0; tries < 40 && readdirSync(submissions).length < 2; tries += 1) {
    app("eval", "new Promise((done) => setTimeout(done, 250))");
  }
  assert.equal(readdirSync(submissions).length, 2);
  app("click", "[data-action=remove-copies]");
  app("click", ".modal .mod-warning");
  for (let tries = 0; tries < 40 && existsSync(file); tries += 1) {
    app("eval", "new Promise((done) => setTimeout(done, 250))");
  }
  assert.ok(!existsSync(file), "local copies are gone");

  open("Rubric report");
  app("click", ".schmoodle-segments input[value=all]");
  app("click", personRow(idOf("Anna")));
  shows("Anna");
  app("wait", ".schmoodle-grader-note");
  assert.equal(evaluate(`document.querySelector(${JSON.stringify(COMMENT)}).disabled`), true);

  open("Blind exam");
  assert.doesNotMatch(textOf(".schmoodle-grading"), /Anna|Ben|Cleo/);

  open("Team project");
  app("wait", ".schmoodle-grader-team");
  app("click", GRADE);
  app("type", "9");
  app("wait", PUBLISH);
  run(`app.commands.executeCommandById("schmoodle:sign-out")`);
  app("wait", "input[inputmode=url]");
  assert.match(moodle.file(DATA), /"grade":"9"/);
  moodle.signIn("grader");
  open("Team project");
  app("wait", PUBLISH);
  assert.equal(evaluate(`document.querySelector(${JSON.stringify(GRADE)}).value`), "9");
  app("click", PUBLISH);
  app("wait", ".modal");
  assert.match(textOf(".modal"), /Anna Albers, Ben Brandt: 9 \/ 10/);
  app("click", CONFIRM);
  waitGone(".schmoodle-grader-publish");
  const team = assignment("Team project").id;
  for (const member of [anna, ben]) {
    assert.equal(Number((await status(member, team)).feedback.grade.grade), 9);
  }

  moodle.noErrors();
  console.log("grading e2e passed");
} finally {
  moodle.stop();
}
