# Contributing

Contributions are very welcome, small ones too.

## Report a problem or an idea

Open an issue. For a bug, say what you did, what you expected, what happened, your Obsidian version and your Moodle version. Never paste passwords, app keys or other people's data.

Most wanted: reports from Windows, Linux and phones, from universities with single sign-on, and from Moodle versions other than 4.5.

## Send a pull request

1. Open an issue first if the change is large.
2. `npm ci`, then `npm run dev`.
3. Before you push: `npm run types`, `npm run lint`, `npm test`, `npm run build`. `.claude/bin/gate` also runs the tests against a local Moodle and a private Obsidian, if you have Docker.
4. Keep the pull request to one topic and say how you checked it.

## Ground rules

- Never lose or overwrite what a user wrote.
- Anything that writes to Moodle asks first and confirms afterwards.
- The plugin is English. UI text lives in `src/i18n`.
- `src/core` stays free of Obsidian, Svelte and DOM code.
- No comments in code except doc comments on exported API.

By contributing you agree that your work is published under the [GNU Affero General Public License](LICENSE), version 3 or later.
