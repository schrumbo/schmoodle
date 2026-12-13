import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { instance, MOODLE, PASSWORD } from "./lib.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const STAMP = `NEWSTEST e2e ${Date.now()}`;
const SUBMIT = ".schmoodle-compose button[type=submit]:not([disabled])";
const CONFIRM = ".modal .mod-cta";
const SENT = ".schmoodle-compose-sent";
const DATA = ".obsidian/plugins/schmoodle/news.json";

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

execFileSync("sh", ["dev/moodle/moodle.sh", "seed", "dev/moodle/seed.d/news.php"], { cwd: ROOT });
const teacher = await moodleAs("teacher");
const student = await moodleAs("student1");
const me = (await teacher("core_webservice_get_site_info")).userid;
const studentId = (await student("core_webservice_get_site_info")).userid;
const courses = await teacher("core_enrol_get_users_courses", { userid: me });
const course = courses.find((each) => each.shortname === "ALG1");
const forums = await teacher("mod_forum_get_forums_by_courses", { "courseids[0]": course.id });
const forum = forums.find((each) => each.type === "news");
const people = await teacher("core_enrol_get_enrolled_users", { courseid: course.id });
const idOf = (name) => people.find((each) => each.fullname === name).id;

const posts = async () =>
  (await teacher("mod_forum_get_forum_discussions", { forumid: forum.id })).discussions.filter(
    (each) => each.name.startsWith(STAMP),
  );
const messages = async () =>
  (
    await teacher("core_message_get_messages", {
      useridto: 0,
      useridfrom: me,
      type: "conversations",
      read: 2,
      newestfirst: 1,
      limitfrom: 0,
      limitnum: 200,
    })
  ).messages.filter((each) => each.smallmessage.includes(STAMP));
const dates = async () =>
  (
    await teacher("core_calendar_get_calendar_events", {
      "events[courseids][0]": course.id,
      "options[userevents]": 0,
      "options[siteevents]": 0,
      "options[timestart]": 1,
    })
  ).events.filter((each) => each.name.startsWith(STAMP));
const notifications = async () =>
  (await student("message_popup_get_popup_notifications", { useridto: studentId })).notifications;

const moodle = instance("news");
const { app, evaluate, run } = moodle;

async function until(script, what) {
  const end = Date.now() + 20_000;
  while (!evaluate(script)) {
    assert.ok(Date.now() < end, `timed out: ${what}`);
    await new Promise((done) => setTimeout(done, 200));
  }
}

const query = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
const text = (selector) => evaluate(`${query(selector)}?.innerText ?? ""`);
const openView = (route) =>
  run(
    `app.workspace.getLeavesOfType('schmoodle')[0].setViewState({type: 'schmoodle', active: true, state: ${JSON.stringify(route)}})`,
  );
const fill = (selector, value) =>
  run(
    `(() => { const field = ${query(selector)}; field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event('input', {bubbles: true})) })()`,
  );
const reload = () => {
  run("app.plugins.disablePlugin('schmoodle').then(() => app.plugins.enablePlugin('schmoodle'))");
  app("command", "schmoodle:open");
  app("wait", ".schmoodle-tabs");
};
const compose = () => {
  moodle.goTo("news");
  app("click", ".schmoodle-news-new");
  app("wait", ".schmoodle-compose, .schmoodle-job");
};
const unreadRow = (title) =>
  `[...document.querySelectorAll('.schmoodle-news li.is-unread')].some((row) => row.innerText.includes(${JSON.stringify(title)}))`;

moodle.start();
try {
  moodle.signIn("student1");
  moodle.goTo("news");
  app("wait", ".schmoodle-news");
  await until(unreadRow("Klausurtermin steht"), "announcement is new");
  await until(unreadRow("Blatt 1 wurde bewertet"), "notification is unread");
  assert.ok(!evaluate(`Boolean(${query(".schmoodle-news-new")})`), "a student cannot announce");

  app("click", "text:Blatt 1 wurde bewertet");
  app("wait", ".schmoodle-news-body .schmoodle-rich");
  const html = evaluate(`${query(".schmoodle-news-body")}.innerHTML`);
  assert.ok(!/<script|<style|onerror|obsidian:|javascript:|abc123|internal-link/i.test(html), html);
  assert.equal(evaluate("window.__hostile ?? null"), null, "nothing from Moodle ran");
  await until(`!(${unreadRow("Blatt 1 wurde bewertet")})`, "notification shown as read");
  const graded = (await notifications()).find((each) => each.subject === "Blatt 1 wurde bewertet");
  assert.equal(graded.read, true, "Moodle knows it was read");
  app("key", "Escape");
  assert.ok(!evaluate(`Boolean(${query(".schmoodle-news-body")})`), "Escape closes the item");

  app("key", "ArrowUp");
  assert.ok(evaluate("document.activeElement.matches('[data-row]')"), "arrows move between rows");

  app("click", "text:Klausurtermin steht");
  app("click", ".schmoodle-news-body button");
  const notes = () => evaluate("app.vault.getMarkdownFiles().map((file) => file.path)");
  await until("app.vault.getMarkdownFiles().length === 1", "note saved");
  const [saved] = notes();
  assert.match(saved, /^Schmoodle\/ALG1\/[^/]+\/\d{4}-\d\d-\d\d Klausurtermin steht\.md$/);
  assert.match(moodle.file(saved), /\*\*Freitag\*\*/);
  app("command", "schmoodle:open");
  app("click", ".schmoodle-news-body button");
  assert.equal(notes().length, 1, "the same content is not saved twice");
  run(`app.vault.adapter.write(${JSON.stringify(saved)}, 'mine')`);
  app("command", "schmoodle:open");
  app("click", ".schmoodle-news-body button");
  await until("app.vault.getMarkdownFiles().length === 2", "second note");
  assert.equal(moodle.file(saved), "mine", "a changed note is never overwritten");

  app("command", "schmoodle:open");
  app("click", ".schmoodle-header .clickable-icon");
  await until("!document.querySelector('.schmoodle-news li.is-unread')", "all read");
  const deadline = (await notifications()).find(
    (each) => each.subject === "Frist rückt näher: Blatt 2",
  );
  assert.equal(deadline.read, true, "mark all reaches Moodle");

  openView({ page: "compose" });
  app("wait", ".schmoodle-empty button");
  assert.ok(!evaluate(`Boolean(${query(".schmoodle-compose")})`), "nothing to send as a student");

  app("command", "schmoodle:sign-out");
  moodle.signIn("teacher");
  run(
    "app.vault.create('Sprechstunde.md', '---\\ntags: x\\n---\\nDie **Sprechstunde** entfällt.')",
  );
  compose();
  app("wait", "input[value=announcement]");
  app("click", ".schmoodle-compose-under button");
  app("wait", ".prompt-input");
  app("type", "Sprechstunde");
  app("key", "Enter");
  await until(`${query(".schmoodle-compose textarea")}.value !== ""`, "note inserted");
  assert.equal(evaluate(`${query(".schmoodle-compose input[type=text]")}.value`), "Sprechstunde");
  assert.ok(!evaluate(`${query(".schmoodle-compose textarea")}.value`).includes("tags:"));
  moodle.replace(".schmoodle-compose input[type=text]", STAMP);
  await until(`Boolean(${query(".schmoodle-compose-preview strong + * strong")})`, "preview");

  app("wait", SUBMIT);
  app("focus", ".schmoodle-compose input[type=text]");
  app("key", "Enter");
  assert.ok(!evaluate("Boolean(document.querySelector('.modal'))"), "Enter alone asks nothing");
  app("click", SUBMIT);
  app("wait", CONFIRM);
  const question = text(".modal");
  assert.ok(question.includes(course.fullname) && question.includes(STAMP), question);
  assert.match(question, /\b3\b/, "names how many can read it");
  app("key", "Escape");
  await until("!document.querySelector('.modal')", "cancelled");
  assert.equal((await posts()).length, 0, "cancel sends nothing");

  app("wait", SUBMIT);
  run(`(() => { const button = ${query(SUBMIT)}; button.click(); button.click() })()`);
  app("wait", CONFIRM);
  assert.equal(evaluate("document.querySelectorAll('.modal').length"), 1, "one question");
  app("click", CONFIRM);
  app("wait", SENT);
  const [posted, ...rest] = await posts();
  assert.equal(rest.length, 0, "posted once");
  assert.match(posted.message, /<strong>Sprechstunde<\/strong>/);
  assert.ok(!posted.message.includes("tags:"));

  app("click", `${SENT} button:not(.mod-cta)`);
  app("wait", "input[value=message]");
  app("click", "input[value=message]");
  app("wait", "input[value=pick]");
  app("click", "input[value=pick]");
  app("click", `.schmoodle-compose-people input[value="${idOf("Sam Sample")}"]`);
  moodle.replace(".schmoodle-compose input[type=text]", `${STAMP} Nachricht`);
  app("click", ".schmoodle-compose textarea");
  app("type", "Bitte Laptops mitbringen.");
  reload();
  compose();
  app("wait", ".schmoodle-compose-people input:checked");
  assert.equal(
    evaluate(`${query(".schmoodle-compose textarea")}.value`),
    "Bitte Laptops mitbringen.",
    "the draft survives a reload",
  );
  app("wait", SUBMIT);
  app("focus", ".schmoodle-compose textarea");
  app("key", process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  app("wait", CONFIRM);
  await until(`document.activeElement === ${query(CONFIRM)}`, "confirm has the keyboard");
  app("key", "Enter");
  app("wait", SENT);
  let sent = await messages();
  assert.deepEqual(
    sent.map((each) => each.useridto),
    [idOf("Sam Sample")],
    "only the chosen person, once",
  );

  app("click", `${SENT} button:not(.mod-cta)`);
  app("wait", "input[value=date]");
  app("click", "input[value=date]");
  app("wait", "input[type=datetime-local]");
  const year = new Date().getFullYear() + 1;
  fill("input[type=datetime-local]", `${year}-03-02T10:00`);
  moodle.replace(".schmoodle-compose input[type=text]", `${STAMP} Termin`);
  app("click", SUBMIT);
  app("wait", CONFIRM);
  app("click", CONFIRM);
  app("wait", SENT);
  const added = await dates();
  assert.equal(added.length, 1, "one date");
  assert.equal(added[0].timestart, evaluate(`new Date(${year}, 2, 2, 10).getTime() / 1000`));

  const html2 = `<p><strong>${STAMP} Teil</strong></p>\n<p>Hallo</p>`;
  const before = Math.max(...sent.map((each) => each.id));
  await teacher("core_message_send_instant_messages", {
    "messages[0][touserid]": studentId,
    "messages[0][text]": html2,
    "messages[0][textformat]": 1,
  });
  const recipient = (id, name) => ({ id, name, messageId: 0, confirmed: false, reason: "" });
  const job = {
    kind: "message",
    courseId: course.id,
    courseName: course.fullname,
    title: `${STAMP} Teil`,
    html: html2,
    attempted: true,
    trouble: { kind: "offline", detail: "" },
    after: before,
    recipients: [
      recipient(studentId, "Mika Muster"),
      recipient(idOf("Sam Sample"), "Sam Sample"),
      recipient(999999, "Ghost"),
    ],
  };
  await evaluate(`(async () => {
    const data = JSON.parse(await app.vault.adapter.read(${JSON.stringify(DATA)}));
    const owner = Object.keys(data.accounts).find((key) => key.endsWith('#${me}'));
    data.accounts[owner].job = ${JSON.stringify(job)};
    await app.vault.adapter.write(${JSON.stringify(DATA)}, JSON.stringify(data));
    return true;
  })()`);
  reload();
  compose();
  app("wait", ".schmoodle-job");
  app("click", ".schmoodle-job .mod-cta");
  app("wait", CONFIRM);
  app("click", CONFIRM);
  await until(
    `document.querySelectorAll('.schmoodle-job-missing li').length === 1 && !document.querySelector('.schmoodle-job progress')`,
    "only the ghost is missing",
  );
  assert.match(text(".schmoodle-job-missing"), /Ghost/);
  sent = (await messages()).filter((each) => each.smallmessage === html2);
  assert.deepEqual(
    sent.map((each) => each.useridto).sort(),
    [studentId, idOf("Sam Sample")].sort(),
    "each got it exactly once",
  );
  app("click", ".schmoodle-job button:not(.mod-cta)");
  app("wait", ".schmoodle-compose");

  app("mobile", "on");
  app("command", "schmoodle:open");
  openView({ page: "compose" });
  app("wait", ".schmoodle-compose textarea");
  assert.equal(
    evaluate(
      "(() => { const view = document.querySelector('.schmoodle').parentElement; return view.scrollWidth - view.clientWidth })()",
    ),
    0,
    "no sideways scrolling on a phone",
  );
  app("mobile", "off");

  moodle.noErrors();
  console.log("news: green");
} finally {
  moodle.stop();
  const answer = await posts();
  for (const each of answer) {
    const thread = await teacher("mod_forum_get_discussion_posts", {
      discussionid: each.discussion,
    });
    await teacher("mod_forum_delete_post", {
      postid: thread.posts.find((post) => !post.parentid).id,
    });
  }
  for (const each of await dates()) {
    await teacher("core_calendar_delete_calendar_events", {
      "events[0][eventid]": each.id,
      "events[0][repeat]": 0,
    });
  }
}
