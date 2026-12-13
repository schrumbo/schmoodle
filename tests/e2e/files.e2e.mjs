import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { instance } from "./lib.mjs";

const moodle = instance("files");
const { app, evaluate, run } = moodle;
const scratch = mkdtempSync(join(tmpdir(), "schmoodle-files-"));

const seed = (script) =>
  execFileSync("sh", ["dev/moodle/moodle.sh", "seed", script], { encoding: "utf8" });

function publish(script, solution) {
  const path = join(scratch, "files-publish.php");
  writeFileSync(
    path,
    `<?php
define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
$course = $DB->get_record('course', ['shortname' => 'ALG1'], '*', MUST_EXIST);
$put = function (string $mod, string $name, string $dir, string $filename, string $content) use ($DB, $course) {
    $instance = $DB->get_record($mod, ['course' => $course->id, 'name' => $name], '*', MUST_EXIST);
    $cm = get_coursemodule_from_instance($mod, $instance->id, $course->id, false, MUST_EXIST);
    $context = context_module::instance($cm->id);
    $fs = get_file_storage();
    $old = $fs->get_file($context->id, "mod_$mod", 'content', 0, $dir, $filename);
    if ($old && $old->get_content() === $content) {
        return;
    }
    if ($old) {
        $old->delete();
    }
    $fs->create_file_from_string(['contextid' => $context->id, 'component' => "mod_$mod", 'filearea' => 'content',
        'itemid' => 0, 'filepath' => $dir, 'filename' => $filename], $content);
};
$put('resource', 'Skript: Sortieren', '/', 'Skript Sortieren.md', "${script}");
$put('folder', 'Material [#1]: Übungen & Lösungen', '/Woche 1/Lösungen/', 'Lösung.md', "${solution}");
`,
  );
  seed(path);
}

const V1 = ["# Sortieren\\n\\nStand 1.\\n", "# Lösung\\n\\nMergesort.\\n"];
const real = (text) => text.replaceAll("\\n", "\n");
const COURSE = "Schmoodle/Algorithmen und Datenstrukturen I";

const paths = () => evaluate("app.vault.getFiles().map((file) => file.path)");
const read = (path) =>
  evaluate(`app.vault.adapter.read(${JSON.stringify(path)}).then((text) => text)`);
const find = (ending) => {
  const found = paths().filter((path) => path.endsWith(ending));
  assert.equal(found.length, 1, `one file ends with ${ending}: ${found}`);
  return found[0];
};
const row = (name) => `[data-file="${name}"]`;
const state = (name, wanted) => app("wait", `${row(name)}[data-state="${wanted}"]`);
const waitFor = (condition, what) =>
  run(`new Promise((done, fail) => {
    const end = Date.now() + 15000;
    const look = async () => {
      if (await (${condition})) return done();
      if (Date.now() > end) return fail(new Error(${JSON.stringify(what)}));
      setTimeout(look, 100);
    };
    look();
  })`);
const stubDefaultApp = () =>
  run(`(window.__external = [], app.openWithDefaultApp = (path) => window.__external.push(path))`);

function openCourse() {
  app("command", "schmoodle:open");
  moodle.goTo("courses");
  app("wait", "[data-course]");
  app("click", '[data-course]:has-text("ALG1")');
  app("wait", row("Skript Sortieren.md"));
}

seed("dev/moodle/seed.d/files.php");
publish(...V1);
moodle.start();
try {
  stubDefaultApp();
  moodle.signIn("student1");
  moodle.goTo("courses");
  app("wait", '[data-course]:has-text("ALG1") .schmoodle-badge.is-accent');

  openCourse();
  state("Skript Sortieren.md", "new");
  assert.equal(
    evaluate(`document.querySelector('a[href="https://visualgo.net/en/sorting"]').target`),
    "_blank",
    "a link activity opens its address",
  );
  assert.ok(
    evaluate(`Boolean(document.querySelector('.schmoodle a[href*="/mod/page/view.php"]'))`),
    "a page opens in Moodle",
  );

  app("focus", ".schmoodle-downloads .mod-cta");
  app("key", "Enter");
  app("wait", ".schmoodle-progress:has(.clickable-icon)");
  state("Lösung.md", "current");
  const script = find("/Skript Sortieren.md");
  assert.ok(script.startsWith(`${COURSE}/`), script);
  assert.equal(read(script), real(V1[0]));
  const folder = "/Material 1 - Übungen & Lösungen";
  find(`${folder}/Übersicht.md`);
  find(`${folder}/Woche 1/Aufgabe 1 alt.txt`);
  find(`${folder}/Woche 1/Größen.csv`);
  find(`${folder}/Woche 1/Lösungen/Lösung.md`);
  assert.ok(
    paths().every((path) => !/[[\]#^|:]/.test(path)),
    "no name breaks a link",
  );

  app("key", "Escape");
  app("wait", "[data-course]");
  waitFor(
    `document.activeElement?.textContent.includes("ALG1")`,
    "Escape steps back to the course it came from",
  );
  app("key", "Enter");
  app("wait", row("Skript Sortieren.md"));
  state("Lösung.md", "current");

  app("focus", row("Skript Sortieren.md"));
  app("key", "ArrowDown");
  assert.notEqual(
    evaluate("document.activeElement.dataset.file ?? ''"),
    "Skript Sortieren.md",
    "arrows move through the course",
  );
  app("focus", row("Skript Sortieren.md"));
  app("key", "Enter");
  waitFor(
    `app.workspace.getActiveFile()?.path === ${JSON.stringify(script)}`,
    "Enter opens the file",
  );
  app("command", "schmoodle:open");
  app("click", row("Größen.csv"));
  waitFor("window.__external.length === 1", "an unknown type goes to the default app");
  assert.equal(
    evaluate(`app.workspace.getLeavesOfType("empty").length`),
    0,
    "no empty tab is left",
  );

  const annotated = `${real(V1[0])}Meine Notiz.\n`;
  run(
    `app.vault.modify(app.vault.getFileByPath(${JSON.stringify(script)}), ${JSON.stringify(annotated)})`,
  );
  app("command", "schmoodle:open");
  app("focus", row("Größen.csv"));
  app("focus", ".schmoodle-tabs [data-tab=courses]");
  app("focus", row("Skript Sortieren.md"));
  state("Skript Sortieren.md", "changed");

  const material = find(`${folder}/Übersicht.md`).replace(/\/Übersicht\.md$/, "");
  const moved = `${COURSE}/Meine Übungen`;
  run(
    `app.fileManager.renameFile(app.vault.getAbstractFileByPath(${JSON.stringify(material)}), ${JSON.stringify(moved)})`,
  );
  run(
    `app.vault.delete(app.vault.getFileByPath(${JSON.stringify(`${moved}/Woche 1/Größen.csv`)}))`,
  );
  openCourse();
  state("Lösung.md", "current");
  state("Größen.csv", "removed");
  assert.equal(
    evaluate(`document.querySelectorAll(".schmoodle-downloads .mod-cta").length`),
    0,
    "a deleted file is not offered again",
  );

  publish("# Sortieren\\n\\nStand 2, neu.\\n", "# Lösung\\n\\nQuicksort, neu.\\n");
  app(
    "click",
    ".schmoodle-header [aria-label=Refresh], .schmoodle-header [aria-label=Aktualisieren]",
  );
  state("Skript Sortieren.md", "update");
  state("Lösung.md", "update");
  app("click", ".schmoodle-downloads .mod-cta");
  state("Skript Sortieren.md", "current");
  state("Lösung.md", "current");
  assert.equal(read(script), annotated, "the changed file is untouched");
  const copy = paths().find((path) => /Skript Sortieren \d{4}-\d\d-\d\d\.md$/.test(path));
  assert.ok(copy, `a dated copy exists: ${paths()}`);
  assert.equal(read(copy), "# Sortieren\n\nStand 2, neu.\n");
  assert.equal(read(`${moved}/Woche 1/Lösungen/Lösung.md`), "# Lösung\n\nQuicksort, neu.\n");
  assert.ok(!paths().some((path) => path.startsWith(`${material}/`)), "the old folder stays gone");
  state("Größen.csv", "removed");

  app("click", ".schmoodle-keep input");
  app("wait", ".schmoodle-keep .is-enabled");
  publish("# Sortieren\\n\\nStand 3, noch neuer.\\n", "# Lösung\\n\\nHeapsort.\\n");
  app("command", "schmoodle:refresh");
  waitFor(
    `app.vault.adapter.read(${JSON.stringify(copy)}).then((text) => text.includes("Stand 3"))`,
    "a kept course downloads by itself",
  );
  waitFor(
    `app.vault.adapter.read(${JSON.stringify(`${moved}/Woche 1/Lösungen/Lösung.md`)}).then((text) => text.includes("Heapsort"))`,
    "also inside a moved folder",
  );
  assert.equal(read(script), annotated);

  run("app.plugins.disablePlugin('schmoodle').then(() => app.plugins.enablePlugin('schmoodle'))");
  const renamed = `${COURSE}/Lösung von gestern.md`;
  run(
    `app.fileManager.renameFile(app.vault.getFileByPath(${JSON.stringify(`${moved}/Woche 1/Lösungen/Lösung.md`)}), ${JSON.stringify(renamed)})`,
  );
  openCourse();
  state("Lösung.md", "current");
  state("Größen.csv", "removed");
  app("wait", ".schmoodle-keep .is-enabled");
  app("click", row("Lösung.md"));
  waitFor(
    `app.workspace.getActiveFile()?.path === ${JSON.stringify(renamed)}`,
    "a rename is followed without the page open",
  );

  app("command", "schmoodle:open");
  app("click", "[data-assignment]");
  waitFor(
    `app.workspace.getLeavesOfType("schmoodle")[0].view.getState().page === "assignment"`,
    "an assignment opens its own page",
  );

  run("app.emulateMobile(true)");
  openCourse();
  const small = evaluate(
    `[...document.querySelectorAll(".schmoodle-page :is(button, a, .schmoodle-keep)")]
      .filter((el) => el.offsetParent && el.getBoundingClientRect().height < 43)
      .map((el) => el.outerHTML.slice(0, 120))`,
  );
  assert.deepEqual(small, [], "touch targets on mobile");
  run("app.emulateMobile(false)");

  moodle.noErrors();
  console.log("files: green");
} finally {
  moodle.stop();
  publish(...V1);
  rmSync(scratch, { recursive: true, force: true });
}
