---
name: herd
description: Runs independent features in parallel as separate Claude sessions in their own git worktrees, visible in Herdr. Use when work splits into long tasks touching different files. Not for reviews or small tasks.
---

# Herd

Each helper is a full session and costs far more than a subagent.

```sh
.claude/bin/herd new <name> [--model opus] "<task and acceptance check>"
.claude/bin/herd ls
.claude/bin/herd rm <name>
```

1. Split so files do not overlap. Give each helper task, scope and acceptance check.
2. Keep working; wait with `hc wait --children any`, never sleep.
3. Steer with `hc send`, read with `hc read --lines 100 <name>`.
4. On a report read the diff: `git diff main...herd/<name>`.
5. Land with `git merge --no-ff herd/<name>`, run `.claude/bin/gate`, then `herd rm <name>`.
