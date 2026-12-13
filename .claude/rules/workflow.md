# Workflow

Standing instruction from the owner: use the agents below without being asked, and test without asking. Enforce rules with lint, tests and `.claude/bin/gate` wherever possible; when a review finds a bug class, add the test or check that catches it.

- Any change beyond a few lines follows the `ship` skill.
- A Stop hook runs `.claude/bin/gate` and asks for due reviews. Treat its message as a task. If a finding does not apply, say why in one line and stop again.
- At most two review rounds per change. Round two only checks round one's fixes.
- Scope and taste questions go to the owner as an interview with a recommended answer; everything else is decided here.

| Work                                               | Who             | Model  |
| -------------------------------------------------- | --------------- | ------ |
| Decisions, architecture, integration               | main session    | Opus   |
| Finding code across many files                     | `explorer`      | Haiku  |
| Implementing a clear, bounded spec                 | `implementer`   | Sonnet |
| Correctness, security and privacy review of a diff | `code-reviewer` | Opus   |
| UI checklist on a diff                             | `ui-auditor`    | Haiku  |
| Using the real plugin, screenshots, flows          | `ux-tester`     | Sonnet |
| Frame times, idle cost, huge courses               | `perf-tester`   | Sonnet |
| Bug still alive after two fix attempts             | `root-cause`    | Fable  |

- Give each agent the scope and acceptance check, not the conversation. Ask for findings.
- A UI change is not done until it was used in the running plugin. Code reading and unit tests do not prove it.
- Parallel features go through the `herd` skill, never parallel edits in one tree.
- Design questions go through `ui-ux-pro-max:ui-ux-pro-max` with the archetypes in `users.md` as audience. Whole-area polish uses the `app-polish` skill.
