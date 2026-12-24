---
name: version
description: Cut a release using .claude/version.json, the next version or a candidate for it, as a dry run first if you like. Also tags a release that was committed by hand, writes that configuration, checks it and repairs version skew.
---

Accept only these arguments after `$jig:version` from the user's request:

- `major`, `minor` or `patch`, alone or followed by `--pre` and a name like `rc`,
  which is letters, digits and hyphens only
- `pre`, alone or followed by such a name
- `release`, alone
- an exact version like `1.4.0`, alone: letters, digits, dots, hyphens and a plus only
- `--allow-breaking`, `--dry-run` or both after any of these, only when the user typed them
- `init`, `doctor`, `--tag-only` or `--repair-skew`, alone

Otherwise show them and stop before running anything.

Resolve `../../..` from the directory of this installed SKILL.md to get the absolute
plugin root. Read [the version workflow](../workflow.md) there first.
Resolve [the engine](../../../scripts/version/release.mjs) and, for init, the
[config reference](../../../templates/version.example.jsonc) from that same plugin.
Find the target repository root with `git rev-parse --show-toplevel` in the
user's workspace. Stop if unavailable. Use that target root as the working
directory for every command and repository edit. Respect native approvals.

When `.claude/version.json` has `pushTag`, `upToDate` or `remoteTagCheck` on, a release asks
the remote before it writes anything, and so do `--dry-run` and `--tag-only`: request network
access for that one command.

The engine keeps the release in progress in `.git`, which the sandbox lets nothing write to.
Request approval for `plan`, `finish`, `push` and `abort` before you run each, or a release
stops at its first write. With `init`, `doctor`, `--dry-run` or `--repair-skew`, `plan` writes
nothing there.

Run the engine's `plan` **exactly once**. Substitute the quoted absolute engine path
and the validated literal argument, with each further word in quotes of its own
(`"minor" "--pre" "rc"`). Capture stdout in a fresh temporary file
outside the repository so even truncated tool output can be recovered.

```sh
result=$(mktemp "${TMPDIR:-/tmp}/jig-version.XXXXXXXX") || exit 1
printf 'Result file %s\n' "$result"
node "/absolute/plugin/root/scripts/version/release.mjs" plan "MODE" > "$result"
rc=$?
cat "$result"
exit "$rc"
```

It can rewrite files immediately. Retain that JSON for the entire workflow,
including across approval pauses. Read the same file in parts if needed.
Never rerun `plan`, even on failure or missing output. Stop and report
unreadable or unexpected results. The engine's later calls are the same script with
`finish`, `push` or `abort` as its only argument, and `push` needs network access too.
Follow the shared workflow for the returned mode, using only its version values.
Use `$jig:version` for follow-up suggestions.
Remove only your temporary result file when finished.
