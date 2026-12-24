---
name: version
description: Bump the project version via the config-driven bump engine, summarize every commit since the last release into a CHANGELOG section, and commit/tag/push per the repo's .claude/version.json. Also supports `init` to generate that config (migrating any existing bespoke version skill) and `--repair-skew` to realign version files without bumping. Use when cutting a release.
argument-hint: "[major|minor|patch [--pre rc] | pre | release | 1.4.0 [--allow-breaking] [--dry-run] | --tag-only | --repair-skew | init | doctor]"
disable-model-invocation: true
allowed-tools: Read, Edit, Write, Glob, Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/version/release.mjs*), Bash(git log*), Bash(git show*), Bash(git diff*), Bash(git describe*), Bash(git status*), Bash(git add *), Bash(git commit *), Bash(git tag *), Bash(git push origin *), Bash(git ls-remote*), Bash(git restore *), Bash(node -e *), Bash(date *), Bash(cat *)
---

# version

Bump the project version, add a changelog section summarizing every commit since
the last release, and commit — in any repo, driven by that repo's `.claude/version.json`.
The deterministic work — dirty-tree check, target resolution, semver math, every version
rewrite, previous-release detection, the changelog section's heading and place — happens in
the plugin's `release.mjs` engine *before this skill begins reasoning*. The skill itself only
summarizes commits and drafts prose, and the engine then checks, commits, tags and pushes the
result. All repo-to-repo variance (which files hold versions, release-marker
convention, changelog format, verify command, push behavior) lives in the config, which
the engine echoes back as `settings` — never hardcode any of it.

## Arguments

`$ARGUMENTS` — one of:

- `major`, `minor`, or `patch` — the next release. With `--pre rc`, the first release
  candidate for it.
- `pre` — the next candidate; `pre rc` moves on from a beta. `release` — the release that
  the candidates were for. All three need `semver.prerelease.enabled` in the config.
- `1.4.0` — that very version, when it comes after the current one.
- `--allow-breaking` after any of these — the user knows that a commit breaks something and
  wants this version all the same.
- `--dry-run` after any of these — say what that release would be, and change nothing.
- `--tag-only` — tag the current version's release, for one that was committed by hand. No
  bump, no changelog.
- `--repair-skew` — force-align every configured version file to the authoritative
  file's current version. No bump, no changelog, no commit; changes are left in the
  working tree for review. One-shot recovery when version drift is discovered.
- `init` — no writes by the engine; it emits a detection report and this skill drafts
  `.claude/version.json` from it.
- `doctor` — no writes; it holds the config against the repo and says what doesn't fit.

No default; fail fast on anything else.

## Preflight context

- Engine result: !`node ${CLAUDE_PLUGIN_ROOT}/scripts/version/release.mjs plan $ARGUMENTS`

If that is the path of a file and a preview, the result was too long to show here: read
the whole file first.

Read and follow `${CLAUDE_PLUGIN_ROOT}/skills/version/workflow.md` with that JSON.
Never rerun preflight. The engine's later calls are
`node ${CLAUDE_PLUGIN_ROOT}/scripts/version/release.mjs finish`, the same with `push`, and, to
call the release off, the same with `abort`. Use plain git verbs from the repo root (no `git -C`),
Read or Glob for file checks, and Edit or Write for changes. Use `/jig:version`
for follow-up suggestions. After init, if verify is set, suggest allowlisting
that command in the repo's `.claude/settings.json`.
