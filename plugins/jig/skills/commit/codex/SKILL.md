---
name: commit
description: Create one conventional commit through jig’s never-stage filter, with optional scope or context and genuine code-diary TIL entries.
---

Use the text after `$jig:commit` as optional scope or context, never as shell input.
Resolve `../../..` from the directory of this installed SKILL.md to get the absolute
plugin root. Read [the commit workflow](../workflow.md) there.
Use the absolute [commit script](../../../scripts/commit/commit.sh) from that root.

Find the target repository root with `git rev-parse --show-toplevel` in the user's
workspace. Stop if unavailable. From that root, explicitly run `git status`,
`git diff --cached`, `git diff` and `git log --oneline -5` (history may be empty).
Follow the workflow with those results. Run the script from the same target root,
quoting its absolute path. Respect sandbox and approval prompts.
