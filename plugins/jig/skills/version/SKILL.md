---
name: version
description: Cut a release by the repo's .claude/version.json. The engine works out the version, collects the commits since the last release, places the changelog section, commits, tags and pushes; this skill writes the notes. Also makes release candidates and dry runs, tags a release that was committed by hand, writes the config with `init`, checks it with `doctor` and realigns version files with `--repair-skew`. Use when cutting a release.
argument-hint: "[major|minor|patch [--pre rc] | pre | release | 1.4.0 [--allow-breaking] [--dry-run] | --tag-only | --repair-skew | init | doctor]"
disable-model-invocation: true
allowed-tools: Read, Edit, Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/version/release.mjs*), Bash(git show*)
---

# version

Cut a release in any repo, driven by that repo's `.claude/version.json`. The plugin's engine,
`release.mjs`, does whatever can be worked out. For a release it has checked the repo, written
the next version, collected the commits since the last one and placed the changelog section
before you read this. Once the section is written it checks the result, commits, tags and
pushes. The prose is yours, and so is every question to the user. What differs from repo to
repo is in the config, which the engine hands you: never hardcode any of it.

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
  bump, no changelog. Where the config pushes releases, this one is pushed next.
- `--repair-skew` — force-align every configured version file to the authoritative
  file's current version. No bump, no changelog, no commit; changes are left in the
  working tree for review. One-shot recovery when version drift is discovered.
- `init` — no writes by the engine; it emits a detection report and this skill drafts
  `.claude/version.json` from it.
- `doctor` — no writes; it holds the config against the repo and says what doesn't fit.

No default; fail fast on anything else.

## The plan

- Engine result: !`node ${CLAUDE_PLUGIN_ROOT}/scripts/version/release.mjs plan $ARGUMENTS`

If that is the path of a file and a preview, the result was too long to show here: read
the whole file first.

Read and follow `${CLAUDE_PLUGIN_ROOT}/skills/version/workflow.md` with that JSON. `plan`
never runs again. The engine's later calls are
`node ${CLAUDE_PLUGIN_ROOT}/scripts/version/release.mjs finish`, the same with `push`, and, to
call the release off, the same with `abort`. Run each as it stands, in a call of its own and
from the repo root, and `git show` likewise: this skill's permissions cover that form only.
Use `/jig:version` for follow-up suggestions.
