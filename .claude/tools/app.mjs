import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const HOME = join(tmpdir(), "schmoodle-app");
const PLUGIN = "schmoodle";

const HELP = `app [-i name] [-w title] <command>
  -w picks another window of the instance by its title, e.g. -w Einstellungen or -w Settings
  start [--mobile] [--light]   build, start a private Obsidian with a scratch vault
  stop                         quit it and delete its data
  reload                       rebuild and reload the plugin
  shot <file.png>              screenshot the window
  tree [selector]              accessibility tree
  click|hover|focus <target>   target: text:..., label:..., role:button=Name or CSS
  down <target> | up <target>  press and release separately
  key <keys>                   e.g. Tab, Shift+Tab, Meta+P, Escape
  type <text>
  command <id>                 run an Obsidian command
  wait <target>
  theme light|dark
  size <width> <height>
  mobile on|off                Obsidian's mobile emulation
  eval <js>                    evaluate in the window, prints JSON
  errors                       console errors since start
  perf begin | perf end        frame times and long tasks in between
`;

const args = process.argv.slice(2);
let name = process.env.SCHMOODLE_APP ?? "main";
let windowTitle = "";
while (args[0] === "-i" || args[0] === "-w") {
  const option = args.shift();
  if (option === "-i") name = args.shift();
  else windowTitle = args.shift();
}
const [command = "help", ...rest] = args;
if (!/^[\w-]+$/.test(name)) fail("instance names are letters, digits, - and _");
const dir = join(HOME, name);
const vault = join(dir, "vault");
const profile = join(dir, "profile");
const stateFile = join(dir, "state.json");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function binary() {
  const found = [
    process.env.OBSIDIAN_BIN,
    "/Applications/Obsidian.app/Contents/MacOS/Obsidian",
    join(homedir(), "AppData/Local/Programs/Obsidian/Obsidian.exe"),
    join(process.env.ProgramFiles ?? "", "Obsidian/Obsidian.exe"),
    "/usr/bin/obsidian",
  ].find((path) => path && existsSync(path));
  return found ?? fail("Obsidian not found; set OBSIDIAN_BIN");
}

function freePort() {
  return new Promise((done, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

async function install() {
  execFileSync("npm", ["run", "-s", "build"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  const target = join(vault, ".obsidian/plugins", PLUGIN);
  await mkdir(target, { recursive: true });
  await cp(join(ROOT, "dist"), target, { recursive: true });
}

function launch(port) {
  const flags = [
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
  ];
  if (process.platform === "darwin" && !process.env.OBSIDIAN_BIN) {
    execFileSync("open", ["-g", "-n", "-a", "Obsidian", "--args", ...flags]);
  } else {
    spawn(binary(), flags, { detached: true, stdio: "ignore" }).unref();
  }
}

async function until(check, what, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      if (Date.now() > end) throw error;
    }
    if (Date.now() > end) fail(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 200));
  }
}

async function connect(port) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = await until(async () => {
    for (const candidate of browser.contexts().flatMap((context) => context.pages())) {
      if (await candidate.evaluate(() => Boolean(window.app?.workspace?.layoutReady))) {
        return candidate;
      }
    }
    return null;
  }, "the Obsidian window");
  return { browser, page };
}

async function otherWindow(browser, title) {
  return until(async () => {
    for (const candidate of browser.contexts().flatMap((context) => context.pages())) {
      if ((await candidate.title()).includes(title)) return candidate;
    }
    return null;
  }, `a window titled ${title}`);
}

async function state() {
  if (!existsSync(stateFile)) fail(`no instance "${name}"; run app start`);
  return JSON.parse(await readFile(stateFile, "utf8"));
}

function pids() {
  const marker = `schmoodle-app/${name}/profile`;
  try {
    const out =
      process.platform === "win32"
        ? execFileSync("powershell", [
            "-NoProfile",
            "-Command",
            `Get-CimInstance Win32_Process -Filter "name='Obsidian.exe'" | Where-Object { $_.CommandLine -replace '\\\\','/' -like '*${marker}*' } | ForEach-Object { $_.ProcessId }`,
          ])
        : execFileSync("pgrep", ["-f", `user-data-dir=.*${marker}( |$)`]);
    return out.toString().split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

function signal(pid, kind) {
  try {
    process.kill(pid, kind);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

async function quit() {
  for (const pid of pids()) signal(pid, "SIGTERM");
  const hard = Date.now() + 5000;
  await until(
    () => {
      const left = pids();
      if (Date.now() > hard) for (const pid of left) signal(pid, "SIGKILL");
      return left.length === 0;
    },
    "Obsidian to quit",
    10000,
  );
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

async function start() {
  await quit();
  await mkdir(join(vault, ".obsidian"), { recursive: true });
  await mkdir(profile, { recursive: true });
  await writeFile(join(vault, ".obsidian/community-plugins.json"), JSON.stringify([PLUGIN]));
  await writeFile(
    join(vault, ".obsidian/appearance.json"),
    JSON.stringify({
      theme: rest.includes("--light") ? "moonstone" : "obsidian",
      nativeMenus: false,
    }),
  );
  await writeFile(
    join(profile, "obsidian.json"),
    JSON.stringify({ vaults: { c0ffee0000000001: { path: vault, ts: Date.now(), open: true } } }),
  );
  await install();
  const port = await freePort();
  launch(port);
  await writeFile(stateFile, JSON.stringify({ port }));
  const { browser, page } = await until(() => connect(port), "the debugging port");
  await page.evaluate(async (id) => {
    await window.app.plugins.setEnable(true);
    await window.app.plugins.enablePluginAndSave(id);
  }, PLUGIN);
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    window.__errors = [];
    const error = console.error.bind(console);
    console.error = (...items) => {
      window.__errors.push(items.map(String).join(" "));
      error(...items);
    };
    window.addEventListener("error", (event) => window.__errors.push(event.message));
    window.addEventListener("unhandledrejection", (event) =>
      window.__errors.push(String(event.reason)),
    );
  });
  if (rest.includes("--mobile")) {
    await page.evaluate(() => window.app.emulateMobile(true));
  }
  console.log(`started "${name}", vault ${vault}`);
  await browser.close();
}

function locate(page, target) {
  if (!target) fail("missing target");
  if (target.startsWith("text:")) return page.getByText(target.slice(5)).first();
  if (target.startsWith("label:")) return page.getByLabel(target.slice(6)).first();
  if (target.startsWith("role:")) {
    const [role, label] = target.slice(5).split("=");
    return page.getByRole(role, label ? { name: label } : {}).first();
  }
  return page.locator(target).first();
}

const actions = {
  async reload(page) {
    await install();
    await page.evaluate(async (id) => {
      await window.app.plugins.disablePlugin(id);
      await window.app.plugins.loadManifests();
      await window.app.plugins.enablePlugin(id);
    }, PLUGIN);
  },
  shot: (page, [file]) => page.screenshot({ path: resolve(file ?? "shot.png"), scale: "css" }),
  async tree(page, [selector = "body"]) {
    console.log(await page.locator(selector).first().ariaSnapshot());
  },
  click: (page, [target, modifier]) =>
    locate(page, target).click(modifier ? { modifiers: [modifier] } : {}),
  hover: (page, [target]) => locate(page, target).hover(),
  focus: (page, [target]) => locate(page, target).focus(),
  async down(page, [target]) {
    await locate(page, target).hover();
    await page.mouse.down();
  },
  async up(page, [target]) {
    await locate(page, target).hover();
    await page.mouse.up();
  },
  key: (page, [keys]) => page.keyboard.press(keys),
  type: (page, words) => page.keyboard.type(words.join(" ")),
  command: (page, [id]) => page.evaluate((id) => window.app.commands.executeCommandById(id), id),
  wait: (page, [target]) => locate(page, target).waitFor(),
  theme: (page, [theme]) =>
    page.evaluate((dark) => {
      document.body.classList.toggle("theme-dark", dark);
      document.body.classList.toggle("theme-light", !dark);
      window.app.workspace.trigger("css-change");
    }, theme !== "light"),
  async size(page, [width, height]) {
    await page.evaluate(([w, h]) => window.resizeTo(w, h), [Number(width), Number(height)]);
    await page.waitForFunction((w) => Math.abs(window.outerWidth - w) < 2, Number(width));
  },
  mobile: (page, [mode]) => page.evaluate((on) => window.app.emulateMobile(on), mode !== "off"),
  async eval(page, words) {
    console.log(JSON.stringify(await page.evaluate(words.join(" ")), null, 2));
  },
  async errors(page) {
    const errors = await page.evaluate(() => window.__errors ?? []);
    console.log(errors.length ? errors.join("\n") : "no errors");
  },
  async perf(page, [mode]) {
    if (mode === "begin") {
      await page.evaluate(() => {
        const perf = { frames: [], long: [], run: true, last: performance.now() };
        window.__perf = perf;
        perf.observer = new PerformanceObserver((list) =>
          perf.long.push(...list.getEntries().map((entry) => entry.duration)),
        );
        perf.observer.observe({ type: "longtask" });
        const tick = (now) => {
          perf.frames.push(now - perf.last);
          perf.last = now;
          if (perf.run) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      return;
    }
    const result = await page.evaluate(() => {
      const perf = window.__perf;
      perf.run = false;
      perf.observer.disconnect();
      const frames = perf.frames.slice(1).sort((a, b) => a - b);
      const at = (share) => frames[Math.floor((frames.length - 1) * share)] ?? 0;
      return {
        frames: frames.length,
        p50: at(0.5),
        p95: at(0.95),
        max: at(1),
        longTasks: perf.long,
      };
    });
    console.log(JSON.stringify(result));
  },
};

if (command === "help") console.log(HELP);
else if (command === "start") await start();
else if (command === "stop") await quit();
else {
  const action = actions[command] ?? fail(HELP);
  const { browser, page: main } = await connect((await state()).port);
  const page = windowTitle ? await otherWindow(browser, windowTitle) : main;
  try {
    await action(page, rest);
  } finally {
    await browser.close();
  }
}
