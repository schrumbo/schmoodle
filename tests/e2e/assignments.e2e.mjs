import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { instance, MOODLE, PASSWORD } from "./lib.mjs";

const moodle = instance("assignments");
const { app, evaluate, run } = moodle;

const once = (url, options = {}) => fetch(url, { ...options, headers: { connection: "close" } });

async function signedIn(username) {
  const answer = await once(`${MOODLE}/login/token.php`, {
    method: "POST",
    body: new URLSearchParams({ username, password: PASSWORD, service: "moodle_mobile_app" }),
  });
  const { token } = await answer.json();
  const call = async (wsfunction, params = {}) => {
    const response = await once(`${MOODLE}/webservice/rest/server.php`, {
      method: "POST",
      body: new URLSearchParams({
        ...params,
        wstoken: token,
        wsfunction,
        moodlewsrestformat: "json",
      }),
    });
    return response.json();
  };
  const { userid } = await call("core_webservice_get_site_info");
  const download = async (url) => (await once(`${url}?token=${token}`)).text();
  return { call, userid, download };
}

execFileSync("sh", ["dev/moodle/moodle.sh", "seed", "dev/moodle/seed.d/assignments.php"], {
  cwd: fileURLToPath(new URL("../..", import.meta.url)),
});

const student = await signedIn("student1");
const teacher = await signedIn("teacher");
const { courses } = await student.call("mod_assign_get_assignments");
const ids = Object.fromEntries(
  courses.flatMap((course) => course.assignments.map((entry) => [entry.name, entry.id])),
);
const ESSAY = "Essay mit Erklärung";
const PDF = "Nur ein PDF";

async function reset() {
  for (const name of [ESSAY, PDF]) {
    await teacher.call("mod_assign_revert_submissions_to_draft", {
      assignmentid: ids[name],
      "userids[0]": student.userid,
    });
    await student.call("mod_assign_remove_submission", {
      userid: student.userid,
      assignid: ids[name],
    });
  }
}

async function inMoodle(name) {
  const status = await student.call("mod_assign_get_submission_status", { assignid: ids[name] });
  const { submission } = status.lastattempt;
  const plugin = (type) => submission?.plugins?.find((entry) => entry.type === type);
  return {
    state: submission?.status ?? "new",
    files: plugin("file")?.fileareas[0].files ?? [],
    text: plugin("onlinetext")?.editorfields[0].text ?? "",
  };
}

const names = async (name) => (await inMoodle(name)).files.map((file) => file.filename).sort();

const count = (selector) =>
  evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const shown = (selector) =>
  evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`);

function pick(button, name) {
  app("click", button);
  app("wait", ".prompt-input");
  app("type", name);
  app("key", "Enter");
}

function today() {
  moodle.goTo("today");
  app("wait", "[data-list=graded]");
}

function open(name) {
  today();
  app("click", `[data-list] [data-row]:has-text("${name}")`);
  app("wait", ".schmoodle-summary");
}

function confirm(...expected) {
  app("wait", ".modal button.mod-cta, .modal button.mod-warning");
  const question = shown(".modal");
  for (const part of expected) assert.ok(question.includes(part), `confirmation names ${part}`);
  app("click", ".modal button.mod-cta, .modal button.mod-warning");
}

const reload = () => {
  run("app.plugins.disablePlugin('schmoodle').then(() => app.plugins.enablePlugin('schmoodle'))");
  app("command", "schmoodle:open");
  app("wait", ".schmoodle-tabs");
};

await reset();
moodle.start();
try {
  moodle.signIn("student1");

  app("wait", ".schmoodle-next");
  assert.ok(shown(".schmoodle-next").includes("Reflexion zur Vorlesung"), "overdue comes first");
  app("wait", "[data-list=graded]");
  assert.ok(shown("[data-list=soon]").includes(PDF), "due soon");
  assert.ok(shown("[data-list=later]").includes(ESSAY), "due later");
  assert.ok(shown("[data-list=graded]").includes("85.00 / 100.00"), "recent grade");
  assert.ok(shown("[data-list=calendar]").includes("Termin für die Sprechstunde"), "calendar");
  assert.ok(shown("[data-list=closed]").includes("Abgabe mit Frist"), "closed is set aside");

  run("app.vault.create('Essay.md', '---\\ntags: [x]\\n---\\nQuicksort teilt **rekursiv**.')");
  run("app.vault.create('Anhang Eins.txt', 'erste Datei')");
  run("app.vault.create('Anhang Zwei.txt', 'zweite Datei')");

  open(ESSAY);
  app("click", "[data-action=edit]");
  app("wait", ".schmoodle-sheet");
  pick("[data-action=add-file]", "Anhang Eins");
  pick("[data-action=from-note]", "Essay");
  app("wait", ".schmoodle-sheet details");
  assert.equal(
    evaluate("document.querySelector('.schmoodle-sheet textarea').value"),
    "Quicksort teilt **rekursiv**.",
    "the note arrives without its properties",
  );
  app("click", "[data-action=upload]");
  confirm(ESSAY, "Algorithmen", "Anhang Eins.txt");
  app("wait", ".schmoodle-success:not(:empty)");
  let found = await inMoodle(ESSAY);
  assert.equal(found.state, "draft");
  assert.deepEqual(await names(ESSAY), ["Anhang Eins.txt"]);
  assert.match(found.text, /<strong>rekursiv<\/strong>/);

  app("click", "[data-action=edit]");
  app("wait", ".schmoodle-sheet");
  pick("[data-action=add-file]", "Anhang Zwei");
  app("focus", "[data-action=add-file]");
  app("key", "Escape");
  app("wait", ".schmoodle-summary");
  assert.ok(
    evaluate("document.activeElement?.dataset.action === 'edit'"),
    "Escape closes the sheet and returns the keyboard",
  );
  reload();
  open(ESSAY);
  app("key", "Tab");
  app("click", "[data-action=edit]");
  app("wait", ".schmoodle-sheet .schmoodle-badge.is-done");
  assert.ok(shown(".schmoodle-files").includes("Anhang Zwei.txt"), "the draft survived a restart");
  assert.deepEqual(await names(ESSAY), ["Anhang Eins.txt"], "nothing was sent meanwhile");
  app("click", "[data-action=upload]");
  confirm("Anhang Eins.txt, Anhang Zwei.txt");
  app("wait", ".schmoodle-success:not(:empty)");
  found = await inMoodle(ESSAY);
  assert.deepEqual(await names(ESSAY), ["Anhang Eins.txt", "Anhang Zwei.txt"]);
  const kept = found.files.find((file) => file.filename === "Anhang Eins.txt");
  assert.equal(await student.download(kept.fileurl), "erste Datei", "the first file is intact");
  assert.match(found.text, /<strong>rekursiv<\/strong>/, "the text is intact");

  assert.ok(
    evaluate("document.querySelector('[data-action=submit]').disabled"),
    "the statement comes first",
  );
  app("click", ".schmoodle-statement input");
  app("click", "[data-action=submit]");
  confirm(ESSAY, "Anhang Zwei.txt");
  app("wait", ".schmoodle-success:not(:empty)");
  assert.equal((await inMoodle(ESSAY)).state, "submitted");
  assert.equal(count("[data-action=edit]"), 0, "a submitted draft is closed");

  const course = "Schmoodle/Algorithmen und Datenstrukturen I";
  const folder = `${course}/Messprotokoll`;
  run(`app.vault.createFolder('${folder}')`);
  run(`app.vault.create('${folder}/Korrektur.txt', 'meine Notizen')`);
  open("Messprotokoll");
  app("wait", ".schmoodle-grade");
  assert.ok(shown(".schmoodle-page").includes("Fehlerrechnung"), "feedback comment");
  app("click", '.schmoodle-row:has-text("Korrektur.txt")');
  app("wait", ".notice");
  assert.equal(moodle.file(`${folder}/Korrektur.txt`), "meine Notizen");
  const added = evaluate(
    `app.vault.getFiles().map((file) => file.path).filter((path) => path.startsWith('${folder}/') && !path.endsWith('/Korrektur.txt'))`,
  );
  assert.equal(added.length, 1);
  assert.equal(moodle.file(added[0]), "Seite 2: Einheit prüfen.\n");

  const home = courses.find((course) =>
    course.assignments.some((each) => each.name === "Messprotokoll"),
  );
  let fetched = 0;
  const outside = createServer((_, response) => {
    fetched += 1;
    response.end();
  });
  await new Promise((done) => outside.listen(0, "127.0.0.1", done));
  const picture = `http://127.0.0.1:${outside.address().port}/seen.gif`;
  run(
    `(() => { const app_ = app.workspace.getLeavesOfType('schmoodle')[0].view.schmoodle; const course = app_.resource('assignments:course:${home.id}'); return course.change((all) => all.map((each) => ({ ...each, intro: '<p>Bild:</p><img src="${picture}" srcset="${picture} 2x"><picture><source srcset="${picture}"><img src="${picture}"></picture><video poster="${picture}"></video>' }))); })()`,
  );
  app("wait", ".schmoodle-rich a");
  await new Promise((done) => setTimeout(done, 1500));
  outside.close();
  assert.equal(fetched, 0, "Moodle content loads nothing from elsewhere");
  assert.equal(count(".schmoodle-rich img"), 0);

  run("app.vault.create('Zu groß.pdf', 'x'.repeat(200000))");
  run("app.vault.create('Blatt.pdf', '%PDF-1.4 klein')");
  open(PDF);
  app("click", "[data-action=edit]");
  pick("[data-action=add-file]", "Zu groß");
  app("wait", ".schmoodle-problems li");
  assert.ok(
    evaluate("document.querySelector('[data-action=upload]').disabled"),
    "a file over the limit cannot be sent",
  );
  pick("[data-action=add-file]", "Blatt");
  app("wait", "[data-action=upload]:enabled");
  assert.ok(!shown(".schmoodle-files").includes("Zu groß"), "with one file allowed it is swapped");
  app("click", "[data-action=upload]");
  confirm(PDF, "Blatt.pdf");
  app("wait", ".schmoodle-success:not(:empty)");
  assert.deepEqual(await names(PDF), ["Blatt.pdf"]);
  assert.equal((await inMoodle(PDF)).state, "submitted");

  app("click", "[data-action=remove]");
  confirm(PDF, "Blatt.pdf");
  app("wait", ".schmoodle-summary [data-action=edit].mod-cta");
  assert.deepEqual(await names(PDF), []);
  assert.equal(moodle.file("Blatt.pdf"), "%PDF-1.4 klein", "the vault file is untouched");

  app("command", "schmoodle:sign-out");
  app("wait", "input[inputmode=url]");
  moodle.signIn("teacher");
  moodle.goTo("today");
  app("wait", ".schmoodle-empty");
  assert.equal(count(".schmoodle-next"), 0, "nothing to hand in where the user grades");

  app("command", "schmoodle:sign-out");
  app("wait", "input[inputmode=url]");
  moodle.noErrors();
  console.log("assignments: green");
} finally {
  moodle.stop();
  await reset();
}
