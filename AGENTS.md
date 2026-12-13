# Schmoodle

Obsidian plugin for Moodle, for students and teachers. Losing or leaking user data is the worst possible bug: vault files, grades, feedback, student submissions, keys. Feel target: Figma inside a native Obsidian look. Claude owns this codebase; long-term clean beats a short-term win, always.

## Commands

- Check everything: `.claude/bin/gate`
- Drive the real plugin in a private Obsidian: `.claude/bin/app help`
- Local test Moodle: `dev/moodle/moodle.sh up` (teacher, student1..3)
- Build: `npm run build` puts the plugin into `dist/`

## Layout

- `src/core` pure logic: no Obsidian, Svelte, Node or DOM APIs; effects are injected
- `src/platform` Obsidian adapters for the core's ports
- `src/ui` Svelte 5 views
- `tests` Vitest

## Rules

- Testing is autonomous. Verify against the real plugin and the local Moodle; never hand the owner manual test steps.
- Writing to Moodle is tested only on the local Moodle. A real Moodle is read only, and only when the owner asks.
- Never drive the owner's Obsidian or vaults; `.claude/bin/app` starts its own.
- Desktop first, mobile safe: no Node or Electron APIs in `src`, except `src/platform/sign-in-window.ts`, which loads them behind `Platform.isDesktopApp`; check `app mobile on` for every view.
- No comments. `/** */` on exported API only, terse.
- The plugin is English only. All UI text goes through the typed tables in `src/i18n`; format dates and numbers with `LOCALE`.
- Commit and push at stable points: terse message, stage by name, no co-author, never force.
- No plans, notes or reports in the repo.
