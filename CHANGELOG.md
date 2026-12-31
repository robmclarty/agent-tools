# Changelog

All notable changes to this marketplace catalog are documented here.

This project uses [Semantic Versioning](https://semver.org/). The version tracks
the catalog itself — each listed plugin is versioned independently in its own
repository or npm package.

## 0.9.0

- Install `godot@robmclarty` 0.3.0 in Claude Code or Codex. Its six skills help you set up a Godot 4 project, check previous runs, rehearse player actions, test exports, inspect recordings and turn recurring problems into proposals for review
- Try the same jump in source and in a rebuilt data pack with [Skiplight](plugins/godot/examples/skiplight/). The example checks how a player recovers from a miss, what happens when they pause mid-jump and how much time they have to release the button
- `jig` 0.3.1 keeps changelog examples inside the repository, even when a file is a symlink. Release preflight also rejects remote names that Git could read as command options
- Jig’s commit workflow now asks whether each fix or unexpected tool behavior holds a lesson for another repository. Each `TIL:` paragraph can span multiple lines and stands on its own in code-diary

## 0.8.0

- `jig` 0.3.0: the engine behind `/jig:version` now carries a release from start to finish. It checks everything that could stop the release before it writes a file, then makes the commit, the tag and the push itself; the model only writes the changelog text. If your verify command fails, the release's files go back to how they were, and a release you call off can be undone the same way
- Coming from `jig` 0.2.0: every `.claude/version.json` still loads, but a config that doesn't mention `marker.tag` now makes tags, a release that pushes its tag needs a connection from the start, Claude Code's own rules and hooks for `git commit` and `git push` no longer see a release, and `bump.mjs` is replaced by `release.mjs`. The plugin README's "From jig 0.2.0" section has the details
- `/jig:version doctor` checks a config against its repository and lists what doesn't fit, and `--dry-run` shows what a release would be; neither writes anything
- `/jig:version` can also release an exact version (`0.6.0`), tag a release that was committed by hand (`--tag-only`) and, where the config allows it, cut release candidates (`minor --pre rc`, `pre`, `release`). It asks first when a commit marked as breaking needs a bigger bump than you gave
- `.claude/version.json` has new optional settings for changelog headings and sections, a writing voice to follow, which commits count, which branch to release from, and nested version keys such as those in npm's lockfile. `/jig:version init` works out more of them for you

## 0.7.0

- Install `jig@robmclarty` in Codex and invoke `$jig:commit` or `$jig:version`. Both skills share their workflows and scripts with Claude Code and use the same `.claude/version.json` and optional `.claude/version.md`
- `jig` now leaves unrelated staged files out of commits and stops before combining staged and unstaged edits to the same file
- CI checks both marketplaces, matching plugin versions and explicit-only invocation on both platforms

## 0.6.0

- `jig` 0.2.0: `version` and `commit-with-til` are now one plugin, `jig`, installed as `jig@robmclarty` and invoked as `/jig:version` and `/jig:commit`. The release engine, the commit script, their tests, and the config template moved byte-identical with history following, so neither skill behaves differently and every repo's `.claude/version.json` works as it did
- `jig` admits a skill that is user-invoked only, per-repo, script-backed, and ambient-free (no hooks, MCP servers, LSP servers, agents, monitors, or `bin/`). The plugin README opens with that rule, and a node test enforces its two checkable clauses by proving each failure against a scratch copy of the plugin
- The `version` and `commit-with-til` entries leave the catalog, which now lists three plugins. Swap installs in one sitting: uninstall both, then install `jig@robmclarty`; the plugin README's Migrating section has the steps

## 0.5.2

- `commit-with-til` 0.1.2: paths are taken literally (`GIT_LITERAL_PATHSPECS=1`), so a glob or `:/` pathspec that reaches `/commit` unexpanded names a file that doesn't exist instead of a set of files the never-stage filter never checked, and `git add -f` can only ever touch a file the index already holds. Found by the push security review; 0.1.1 shipped with the hole

## 0.5.1

- `commit-with-til` 0.1.1: `/commit` now commits a tracked file that lives under a gitignored directory. `git add` exits 1 on such a path even as it stages the file, and the script used to abort between staging and committing. An untracked path that `.gitignore` excludes is now reported as `(gitignored)` and skipped like any other never-stage match, and the script gained its first tests
- This catalog's own `/version` config now tags each release and pushes the tag

## 0.5.0

- `version` 0.2.0: in a repo that keeps its changelog entries under `## Unreleased` (or keep-a-changelog's `## [Unreleased]`), `/version` now promotes that section — renaming the heading in place and adding entries only for commits it doesn't already cover — instead of drafting a duplicate from commit subjects; keep-a-changelog repos get an empty `## [Unreleased]` put back
- `version`: `/version init` reads the changelog style from the first release heading, past any Unreleased section at the top
- `ast-grep-rules` 0.2.0: `/rule` can write location rules — conventions about where a file lives, like "unit tests sit in `__tests__/`" — as `kind: program` scoped by `files:`/`ignores:`, with a fixture that holds only `invalid:` cases and a real `scan` of a throwaway tree to prove the globs

## 0.4.0

- Add `ast-grep-rules` plugin — adaptive structural lint for TypeScript, hosted under `plugins/ast-grep-rules`. Five skills (`/init`, `/audit`, `/rule`, `/lesson`, `/mine`) sit on four zero-dependency scripts that resolve the per-repo contract, own the rules inventory and scan modes, scaffold rule + test-fixture pairs, and install worked examples
- `/audit` is the headline path: diff the conventions a repo's docs state against the rule ids it actually enforces, and report the gaps
- A `PostToolUse` friction gate notices edits that take work back and offers `/lesson`; `/mine` reads the log back and routes each entry to wherever it can be enforced. The gate is a deterministic script rather than a prompt hook, so the trigger fires the same way every time
- Ship a technique cookbook of worked rules and tests under `examples/`, replacing the earlier opt-in starter tiers
- Add `scripts/check.sh` — the repo's single check command, running marketplace validation and `node --test` over the whole tree in one pass
- Add `scripts/scratch-repo.sh` — a throwaway-repo harness for exercising plugin skills end to end
- Extend `validate-marketplace.sh` and CI to verify that remote plugin sources carry a plugin manifest

## 0.3.0

- Remove the deprecated `trellis` plugin (superseded by ridgeline, which is a standalone CLI rather than a Claude Code plugin)
- Add per-plugin READMEs for `version` and `commit-with-til`

## 0.2.0

- Add `version` plugin — a portable, config-driven `/version` release skill hosted in this repo under `plugins/version`
- Add `commit-with-til` plugin — conventional commits with TIL extraction for code-diary, hosted under `plugins/commit-with-til`
- Support hosting single-skill plugins directly in the catalog repo via relative-path (`./plugins/<name>`) sources, in addition to npm and github
- Extend `validate-marketplace.sh` to accept relative-path sources and check local plugin layout; widen the CI path filter to `plugins/**`

## 0.1.2

- Rename the catalog repo to `agent-tools` and update the README install command; name is deliberately agent-agnostic for future multi-agent support
- Add a sunrise banner image to the README

## 0.1.1

- Correct `plumbbob` source from github to npm (it ships a compiled CLI)
- Add MIT `LICENSE` for the catalog repo
- Add `scripts/validate-marketplace.sh` and a GitHub Actions workflow validating manifest structure and source reachability

## 0.1.0

- Initial marketplace catalog with `plumbbob` (npm) and `trellis` (github) plugins
- Add `/version` skill to bump the catalog version and update this changelog
