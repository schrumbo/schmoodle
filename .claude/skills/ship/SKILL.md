---
name: ship
description: Default path for every Schmoodle change beyond a few lines, from spec to commit, with agents for implementation, review and testing in the real plugin. Use without being asked.
---

# Ship

1. **Spec.** Outcome, acceptance check, every state of the flow (entry, hover, focus, loading, empty, offline, error, undo, exit) and the archetypes it touches. For UI consult `ui-ux-pro-max:ui-ux-pro-max`; shorten the flow before polishing it.
2. **Locate.** LSP and `explorer`.
3. **Build.** `implementer` when the spec is clear and isolated; yourself when it needs judgment. Bugs start with a failing test.
4. **Gate.** `.claude/bin/gate` until green.
5. **Verify.** In parallel: `code-reviewer`; for `src/ui` also `ui-auditor` and `ux-tester`; for lists, sync, parsing or rendering also `perf-tester`.
6. **Fix.** Verify each finding, fix the real ones, gate again. At most two rounds.
7. **Commit.** Stage by name, check the diff for personal data, terse message, no co-author, never push.
8. **Report.** What works now, with evidence, and what is open.
