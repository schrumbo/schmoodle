# Schmoodle

Your Moodle™ courses, assignments and grading inside Obsidian, for students and teachers.

![Deadlines on the start page](assets/today.png)

> Early version (0.1.0), not in the community plugin store yet. Tested with Moodle 4.5 on desktop.

## For students

- **Today**: what is due, ordered by urgency, plus recent grades and feedback.
- **Courses**: course files in your vault, one folder per course and section. A file you changed is never overwritten.
- **Assignments**: hand in vault files or a note, check the status, read feedback.
- **News**: announcements and notifications.

![A course with its files](assets/course.png)

## For teachers

- **Grading**: work through submissions by keyboard (`J`/`K`, `Mod+Enter`), keep grades as local drafts, publish when you are ready.
- **News**: send announcements, messages and course dates written in Obsidian. You see course, recipients and content before anything is sent.

![Grading a submission](assets/grading.png)

Moodle decides per course what you may do; Schmoodle offers exactly that.

## Install

You need Obsidian 1.11.4 or newer, Node.js 22 or newer, and a Moodle that allows access for the Moodle app.

```sh
git clone https://github.com/schrumbo/schmoodle
cd schmoodle
npm ci
npm run build
mkdir -p "/path/to/vault/.obsidian/plugins/schmoodle"
cp dist/* "/path/to/vault/.obsidian/plugins/schmoodle/"
```

Then enable Schmoodle under Settings → Community plugins.

## Sign in

Enter the address of your Moodle. Then use your username and password, or **your school login**: a window shows your Moodle's own login page, including single sign-on, and closes when you are done. No keys to look for.

The window is desktop only. On phones, and if the window fails, Schmoodle shows how to paste a sign-in link instead.

## Privacy and network use

- Schmoodle talks only to the Moodle address you enter. No other server, no telemetry.
- You need an account on that Moodle.
- Your password is never stored. In the sign-in window you type it into Moodle or your school's page, not into Schmoodle. The access key is kept in Obsidian's secret storage, not in your vault.
- Pictures and media from other servers inside Moodle content are not loaded.
- Downloaded submissions contain other people's personal data. Check your school's rules, especially if your vault is synced.

## Limits

- Teachers cannot upload course material: Moodle does not offer this to apps.
- Grades for rubrics, marking guides and marking workflows are entered in Moodle.
- Quizzes, forums and other activities open in Moodle.
- Not yet tried on a real phone, on Windows or Linux, or with a university's single sign-on.

## Commands

Open, Show deadlines, Show courses, Show grading, Show news, New announcement or message, Refresh, Sign out. Downloads go to the folder `Schmoodle`; change it in the settings.

## Development

```sh
npm ci
npm run dev
.claude/bin/gate
```

The gate runs formatting, types, lint, unit tests, the build, and tests against a local Moodle in a private Obsidian. Those last ones need Docker and an installed Obsidian; the Moodle source is fetched on first run.

See `AGENTS.md` for the project rules.

## Contributing

Contributions are very welcome: bug reports, ideas, reports from other Moodle versions, devices and sign-in methods, and pull requests. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Copyright (C) 2026 Schrumbo. Schmoodle is free software under the [GNU Affero General Public License](LICENSE), version 3 or later.

Moodle™ is a registered trademark of Moodle Pty Ltd. Obsidian is a trademark of its owner. Schmoodle is not affiliated with or endorsed by either.
