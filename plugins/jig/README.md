# jig

Guided per-repo workflows for Claude Code and OpenAI Codex, bundled under one rule. A skill
belongs in jig when it is all four of these:

- **User-invoked only.** A skill only you can type stays out of the model's
  context until you type it, so the bundle can keep growing without taxing every
  session it is installed in.
- **Per-repo.** Each skill reads the repository it runs in, through a config
  that lives in that repo (`.claude/version.json`, say), so one install serves
  every project and nothing about a project lives in the plugin.
- **Script-backed.** The deterministic part of a workflow (semver math, a
  never-stage filter) belongs in a script the model calls, where it runs the same
  way every time and can be tested.
- **Ambient-free.** Nothing here runs outside your turn: no hooks, MCP servers,
  LSP servers, agents, monitors, or `bin/`. The skill-local
  `agents/openai.yaml` files contain display metadata and invocation policy.

The rule is what tells the next candidate whether it belongs. Two skills meet it
today:

- [`/jig:version`](#version) cuts a release from `.claude/version.json`.
- [`/jig:commit`](#commit) lands a conventional commit through a never-stage
  filter.

## Install

In Claude Code:

```shell
/plugin marketplace add robmclarty/agent-tools
/plugin install jig@robmclarty
```

In a terminal with Codex CLI (tested with 0.178.0):

```shell
codex plugin marketplace add robmclarty/agent-tools
codex plugin add jig@robmclarty
```

Start a fresh session in your repository. Codex CLI also offers `/plugins`
for installation and `/skills` or `$` for picking a skill. Use the full
namespaced skill name in the prompt.

| Claude Code | Codex CLI |
|---|---|
| `/jig:commit` | `$jig:commit` |
| `/jig:commit auth` | `$jig:commit auth` |
| `/jig:version patch` | `$jig:version patch` |
| `/jig:version minor` | `$jig:version minor` |
| `/jig:version major` | `$jig:version major` |
| `/jig:version init` | `$jig:version init` |
| `/jig:version --repair-skew` | `$jig:version --repair-skew` |

Whatever `/jig:version` takes [below](#version), `$jig:version` takes too.

To update from GitHub, run `codex plugin marketplace upgrade robmclarty` then
`codex plugin add jig@robmclarty`. For Claude Code, run
`claude plugin marketplace update robmclarty` then `claude plugin update jig@robmclarty`.
Restart the client. See [local development](../../README.md#local-development)
for an isolated install and the full test command.

Coming from the separate `version` and `commit-with-til` plugins? See
[Migrating](#migrating).

## How the platforms share jig

Each skill lives in one folder. For example:

```text
skills/version/
├── workflow.md          # Shared release procedure
├── SKILL.md             # Claude Code preflight
└── codex/
    ├── SKILL.md         # Codex preflight
    └── agents/openai.yaml
```

Claude Code expands `$ARGUMENTS` and `${CLAUDE_PLUGIN_ROOT}` and runs the
inline preflight. The Codex manifest lists each nested `codex/` directory.
Codex takes arguments from the prompt and resolves resources relative to
its installed entrypoint. Its sandbox can require approval for writes,
Git or network access. Claude's allowlist has no effect there.

Both entrypoints read the same `workflow.md` and run the same scripts in
the **target repository**. No Codex-specific repo config is needed.

## version

`/jig:version` cuts a release — bump the version, summarize commits into a
changelog section, commit (and optionally tag/push) — in **any** repo, adapting
to each via a small per-repo config file. It replaces the bespoke, copy-pasted
version skill that otherwise accumulates in every project.

The design splits three concerns:

- **A shared workflow** ([version workflow](skills/version/workflow.md)) — the release workflow, the
  same everywhere. Drafts the changelog prose and calls the engine for the rest.
- **A deterministic engine** (`scripts/version/release.mjs`, zero dependencies) —
  every check, target resolution, semver math, every version rewrite,
  previous-release detection, the changelog section's place, the commit, the tag and
  the push.
  Its `plan` runs once per valid invocation.
  Codex explicitly executes it and retains its JSON. A bump rewrites files
  immediately, so never run it again to recover missing output.
- **A per-repo config** (`.claude/version.json`) — everything that differs from
  repo to repo. Generated once by `/jig:version init`.

### Quick start

Once per repo, generate the config (it inspects the repo and, if you already
have a bespoke version skill, migrates its conventions):

```shell
/jig:version init
```

Check that it fits, now and after you change it or the repo:

```shell
/jig:version doctor
```

It reads only, and asks no remote. [What it finds](#what-doctor-finds) is listed below.

Then cut releases:

```shell
/jig:version patch     # 0.4.6 → 0.4.7
/jig:version minor     # 0.4.6 → 0.5.0
/jig:version major     # 0.4.6 → 1.0.0
/jig:version 0.6.0     # that very version
```

Add `--dry-run` to any of them to see what the release would be, its section included,
before anything is written.

A bare `/jig:version` lists the versions you could make. When a commit says it breaks
something, a smaller bump than that needs is a question first; `--allow-breaking` answers it.

Where `semver.prerelease.enabled` is set, cut release candidates on the way:

```shell
/jig:version minor --pre rc   # 1.1.0 → 1.2.0-rc.1
/jig:version pre              # 1.2.0-rc.1 → 1.2.0-rc.2
/jig:version pre rc           # 1.2.0-beta.3 → 1.2.0-rc.1
/jig:version release          # 1.2.0-rc.2 → 1.2.0
```

Recover from version drift across files (realign every target to the
authoritative version without bumping; leaves changes uncommitted for review):

```shell
/jig:version --repair-skew
```

Tag a release that was committed by hand and never tagged, without bumping anything:

```shell
/jig:version --tag-only
```

The tag goes on the newest commit that marks the current version. In a repo that has released
nothing yet the last commit will do, if the changelog has a section for that version. Anywhere
else you hear how to tag the right commit by hand.

What the config pushes for a release is pushed then as well, so with `publish.pushTag` this tag
starts whatever your CI does with one. `publish.confirm` has you asked first.

### What a release does

1. The engine checks everything that can stop a release before it writes a file:
   a clean tree (a release commit must contain only the bump + changelog), the
   branch, the version files, a tag or changelog section that exists already, and
   that there is something to release. If a commit breaks something and the bump
   doesn't say so, it asks first. Then it rewrites every configured version target,
   puts a section for the release in the changelog, under the heading your config
   selects, and reports the commits since the previous release.
2. The skill writes that section's text from the commits, in the sections your
   config selects, and prints it for you to see before it's committed. If the
   changelog opened with an Unreleased section (`## Unreleased` or `## [Unreleased]`)
   that already held entries, that section is the release, and the skill only adds
   entries for commits it doesn't cover. A release candidate leaves it alone and
   gets a section below it, for what is new since the last candidate. The release
   after them covers everything since the last final one.
3. The engine checks the section, runs your narrow verify command (if any), and
   commits and tags exactly the release's files, with your marker convention. If the
   check fails, those files go back to what they were. If somebody commits or stages
   something while it runs, nothing is committed and you hear what it was. Nothing is
   retried, amended or forced past a hook.
4. The engine pushes the branch, then the tag, whichever your config asks for, after
   the skill has asked you if it says to. It sends what the release made and nothing
   that came later, and without an `origin` it leaves it at that.

Claude Code lets the skill call the engine without asking you, until your next message. So
when a release has waited for you on the way, for an answer or an edit, it may ask before
the call that comes after.

### Configuration

`.claude/version.json` — see [`templates/version.example.jsonc`](templates/version.example.jsonc)
for a fully annotated reference. Only `targets` is required; every other section
has defaults.

| Key | Purpose |
|-----|---------|
| `targets[]` | Where versions live. The **first** entry is authoritative (read from); the rest are force-written each bump (self-healing skew). Each is a `json` target (a `key`: a dot-path, or a list of segments like `["packages", "", "version"]` for npm's lockfile) or a `regex` target (a `match` literal with one `{semver}` placeholder). |
| `discover[]` | Glob rules whose matches join the target set — for lockstep monorepos. A discovered file that exists but doesn't match its pattern fails loudly. |
| `driver` | Escape hatch: a repo-local script that performs all writes for repos too bespoke to describe declaratively. The engine still owns semver math and release detection. |
| `marker` | Release-marker convention — the commit message (`commit`), whether to tag (`tag`, which is on unless it's `false`) and how the tag is named (`tagName`), whether tags are authoritative for finding the previous release, and any `legacy` patterns still in history. |
| `changelog` | `path`, and `style` (`sections` \| `keep-a-changelog` \| `flat`), which stands for a heading, the sections and how they look. Keys of their own override each part: `heading`, `sections`, `sectionStyle`, `lead`, `preamble`, `unreleased`. An optional `linkRef` adds link references, `voice` names a file or folder of prose you wrote yourself, for the notes to sound like (without it, the exemplars of checkride's `prose` check), `draft: "conventional"` lists the commits instead of writing about them, and `review: "pause"` waits for your edit of the notes. |
| `extraFiles` | Other files that a release may edit and commit, like a roadmap that gets a date. |
| `skew` | What a secondary version file that disagrees means: `heal` (the default) rewrites and reports it, `refuse` stops the release. |
| `preflight` | `branch` names the only branch to release from, `upToDate` a remote branch that must hold nothing new (`"origin/main"`), and `remoteTagCheck` says whether to ask `origin` for the tag: `"auto"` does when tags are pushed, so such a release needs a connection from the start, and `false` never does. |
| `range` | Which commits the notes are drawn from: `exclude` lists patterns for subjects to leave out (`["^chore\\(plan\\):"]`; a breaking commit always stays), `typeMap` moves a conventional commit type to another section (`{ "perf": "Fixed" }`), and `bodies: false` hands over subjects alone. |
| `semver` | `preOneBreaking` is the bump a breaking change needs before 1.0.0 (`minor`). `prerelease.enabled` allows release candidates: set it once the repo's CI treats their tags as such. `prerelease.ids` lists their names (`alpha`, `beta`, `rc`) and `prerelease.start` is the number of the first (`1`). |
| `verify` | A narrow command run on the (version + changelog) diff before staging. `null` for none. |
| `publish` | `pushTag`, `pushBranch`, `confirm` (ask first — set when a push triggers external machinery like a CI publish), and `followUps`, lines to end the report with. |

Repo-specific workflow prose that can't be expressed declaratively (a CI
approval gate, why verify is intentionally skipped) goes in `.claude/version.md`;
the skill reads it automatically when present.

#### Examples

Single npm package, bare `vX.Y.Z` commit marker, dated sectioned changelog:

```json
{
  "targets": [{ "type": "json", "path": "package.json", "key": "version" }],
  "marker": { "commit": "v{version}", "tag": true, "tagAuthoritative": true },
  "changelog": { "style": "sections" },
  "verify": "npm run lint:markdown",
  "publish": { "pushTag": true }
}
```

Lockstep monorepo (root + every package manifest + opt-in version constant):

```json
{
  "targets": [{ "type": "json", "path": "package.json", "key": "version" }],
  "discover": [
    { "glob": "packages/*/package.json", "type": "json", "key": "version" },
    { "glob": "packages/*/src/version.ts", "type": "regex", "match": "export const version = '{semver}';" }
  ],
  "marker": { "commit": "v{version}", "tag": true, "tagAuthoritative": true }
}
```

Non-JavaScript project (version in a source constant):

```json
{
  "targets": [{ "type": "regex", "path": "src/main.odin", "match": "VERSION :: \"{semver}\"" }],
  "marker": { "commit": "v{version}" },
  "changelog": { "style": "flat" }
}
```

#### What `doctor` finds

An error would stop a release or send it out wrong. A warning lets one through, and something
about it is likely not what you meant.

| Finding | | What it means |
|---|---|---|
| `target-unreadable` | error | A version file isn't there, or has no version where the config says. |
| `targets-disagree` | warning | A version file lags behind the first. An error when `skew` is `refuse`. |
| `lockfile-out-of-step` | warning | `package-lock.json` or `uv.lock` repeats the version, and no target covers it. The message holds the target to add. |
| `file-ignored` | error | Git ignores a version file or the changelog, so a release can't commit it. |
| `driver-missing`, `voice-missing` | error | The config names a path with nothing at it. |
| `heading-mismatch` | warning | The newest release in the changelog is headed another way than the next one would be. |
| `anchor-mismatch` | error | The workflow that makes the GitHub Release looks for a heading that the config doesn't write, so the notes would be generated ones. |
| `previous-release-not-found` | warning | The changelog or a tag tells of a release that `marker` doesn't find, so the next one would take in commits that are out already. |
| `prerelease-publish`, `prerelease-release` | error | Release candidates are enabled, and a workflow would take one for a release. |
| `prerelease-version` | warning | Release candidates are enabled, and a version file has no room for one: an `Info.plist`, or `uv.lock`, which spells it differently. |
| `unknown-key` | warning | A key that nothing reads, most likely misspelled. |

The workflow is any under `.github/workflows` whose `awk` finds the notes in the changelog,
like `$0 ~ "^## " tag "([ ]|$)"`. One that finds them in another way isn't checked.

### The engine, standalone

`scripts/version/release.mjs` is usable on its own — it always prints one JSON
object and exits 0 even on expected failures (so a slash-command preflight never
swallows the error). Set `JIG_ROOT` to the absolute jig package directory
and run from the target repo:

```shell
node "$JIG_ROOT/scripts/version/release.mjs" plan init            # detection report, no writes
node "$JIG_ROOT/scripts/version/release.mjs" plan doctor          # what in the config doesn't fit, no writes
node "$JIG_ROOT/scripts/version/release.mjs" plan patch --dry-run # the release's facts, no writes
node "$JIG_ROOT/scripts/version/release.mjs" plan patch           # bump; JSON states the release's facts
node "$JIG_ROOT/scripts/version/release.mjs" finish               # commit and tag it, once its section is written
node "$JIG_ROOT/scripts/version/release.mjs" push                 # send the branch and the tag, per config
node "$JIG_ROOT/scripts/version/release.mjs" abort                # or put its files back
node "$JIG_ROOT/scripts/version/release.mjs" plan --tag-only      # tag a release that has none
node "$JIG_ROOT/scripts/version/release.mjs" plan --repair-skew   # realign targets, no bump
```

What it did, or why it didn't, is the object's `mode`:

| Call | `mode` |
|---|---|
| `plan` and a release | `planned`, or `dry-run` when you asked for one. `confirm` when a commit breaks something that the version doesn't say. `usage` when no release fits what you typed, with the versions you could make. |
| `plan` and one of the others | `init`, `doctor`, `tagged` or `repair-skew`. |
| `finish` | `finished`. `invalid_changelog` when the section isn't ready, with what to mend. `verify_failed` when the check found something, and then the release's files are back as they were. `commit_failed` when a hook or Git turned the commit down, and then it's all still staged. |
| `push` | `pushed`. `push_skipped` when there's nothing to send, or no `origin`. `push_failed` when some of it didn't get through; call it again once the cause is gone. If `origin` had moved on, merge what's there (don't rebase) and push the branch yourself first: `push` sends the release's own commit and no merge. |
| `abort` | `aborted`: the release's files are back as they were before `plan`. A commit that has the release in it stays, and you hear which one it is. |
| any of them | `error`, with an `error_type` for a script and a `message` for a person. |

It requires recent Node and a Git repository. All modes except `init`
require `.claude/version.json`.

## commit

`/jig:commit` creates conventional commits and extracts **TIL** ("today I
learned") entries for [code-diary](https://github.com/robmclarty/code-diary).
The model composes the message; a deterministic script owns staging and enforces
a never-stage filter, so secrets and junk can't slip into a commit.

### Usage

```shell
/jig:commit
/jig:commit some scope or context
```

The skill inspects the repo state (status + staged/unstaged diffs + recent
commits for style reference), decides which paths belong in the commit, composes
a `type(scope): summary` message, and hands staging + committing to the script in
a single tool call. Invocation authorizes the commit. Unrelated staged files
stay staged. If a selected file has both staged and unstaged changes, jig
stops so you can resolve the split. After a failed hook, the skill can use
`--retry-hook` to include corrections to its own staging. Filters and hooks
run again for a new commit.

### How it works

Two pieces:

- **[Commit workflow](skills/commit/workflow.md)** — the model's side: read the diff, group changes,
  write a conventional-commit message, add a TIL if it holds a lesson for other
  repos, and call the script.
- **`scripts/commit/commit.sh`** — the deterministic guard. Reads the message
  from a single-quoted stdin heredoc (so apostrophes, backticks, and `$` need no
  escaping), applies the never-stage filter, stages the survivors, and commits.

The message is piped in, never passed as a shell argument — one quoting layer,
no escaping of the body.

#### Never-stage filter

Paths are taken literally (`GIT_LITERAL_PATHSPECS=1`): no globs, no `:(magic)`, so
the filter always sees the exact file git will stage.

The script skips (and reports on stderr) paths matching:

- **secrets** — `.env` / `.env.*` (except `.env.example`, `.env.sample`),
  `*.pem`, `*.key`, `*.secret`, `*.token`, `token(s).json`, `*credentials*`
- **logs** — `*.log`
- **gitignored** — untracked paths that `.gitignore` excludes (a tracked file
  under an ignored directory is not ignored, and still stages)
- **oversize** — files larger than 1 MB
- **binary** — only with `--block-binary` (off by default, since the heuristic
  mis-flags legitimate committed binaries like snapshots and fixtures)
- **empty directory** — a directory arg that expands to nothing stageable

Directory arguments are expanded to their tracked + untracked-not-ignored files,
so passing a directory behaves like passing every file under it.

### TIL lines

A TIL is a lesson that helps in another repo, and code-diary collects them for
long-term memory. After every fix, the skill asks whether it holds one: would this
help in another repo? If not, the commit has none.

code-diary reads a TIL from a line that starts with exactly `TIL:` to the end of its
paragraph, so it may wrap. It has to make sense to someone who sees neither the
commit nor the repo.

```
fix(internal-tools): handle timezone offsets with half-hour increments

India Standard Time (+0530) and similar half-hour offsets were being
truncated to whole hours during day segment calculation.

TIL: not all UTC offsets are whole hours (IST is +05:30, Nepal +05:45), so
parse the minutes of an offset as well as its hours.
```

## Migrating

### From a version skill of your own

Say a repo has its own skill in `.claude/skills/version/`. It bumps `package.json`, commits
`chore: release 1.2.3`, tags that `v1.2.3` and pushes the tag, which starts a publish. The
changelog has headings like `## [1.2.3] - 2026-01-02`. Your skill is `/version` and jig's is
`/jig:version`, so they can sit side by side until you're sure.

1. **Write the config.** `/jig:version init` reads your skill, the changelog, the history
   and the release workflow, and proposes something like this:

   ```json
   {
     "targets": [{ "type": "json", "path": "package.json", "key": "version" }],
     "marker": { "commit": "chore: release {version}" },
     "changelog": { "style": "keep-a-changelog" },
     "publish": { "pushTag": true, "confirm": true }
   }
   ```

   It writes nothing until you agree.
2. **Check it.** `/jig:version doctor` holds the config against the repo. Settle
   [what it finds](#what-doctor-finds) and run it again, until it finds nothing.
3. **Try it.** Commit the config, because a release starts from a clean tree. Then
   `/jig:version patch --dry-run` says what 1.2.4 would be, with its tag, its files and its
   section, and changes nothing. Hold that against your last release.
4. **Switch.** Delete `.claude/skills/version/`, unless `init` did that for you, and commit.
   `/jig:version patch` makes the release.

To go back, restore that folder from Git and delete `.claude/version.json`.

### From jig 0.2.0

Every config loads as it is. Read these five, then run `/jig:version doctor` in each repo:

- **Tags are on unless a config turns them off.** One that says nothing about `marker.tag`
  made none before, and makes them now. Set it to `false` where you want none.
- **A release stops before it changes a file** when there's nothing new to release, or its
  tag or changelog section exists already. When a commit breaks something that the bump
  doesn't say, you're asked first.
- **A release that pushes its tag needs a connection from the start,** to ask `origin`
  whether that tag exists. `"preflight": { "remoteTagCheck": false }` turns that off.
- **Claude Code's rules and hooks for `git commit` and `git push` don't see a release.** The
  engine runs Git itself now. Git's own hooks still run. `"publish": { "confirm": true }` has
  the skill ask you before it pushes.
- **`bump.mjs` is gone.** A script that ran `bump.mjs patch` runs `release.mjs plan patch`. That
  puts a section in the changelog too, and `release.mjs finish` makes the commit and the tag.

### From the `version` and `commit-with-til` plugins

jig replaces the separate `version` and `commit-with-til` plugins, which this
marketplace no longer lists. Do the whole swap in one sitting: once the old
entries are gone from the catalog, a half-done swap leaves a skill with no
source.

```shell
/plugin uninstall version
/plugin uninstall commit-with-til
/plugin install jig@robmclarty
```

Every repo's `.claude/version.json` and `.claude/version.md` stay where they are;
those files belong to the repo, not to the plugin. What changed [since jig
0.2.0](#from-jig-020) goes for them too. From here on, type `/jig:version` and
`/jig:commit`.

If you once ran the commit skill from your user-level skills directory at
`~/.claude/skills/commit-with-til`, delete that directory after installing, so
`/jig:commit` is the one commit path.

## Adding a skill

1. Put the shared instructions in `skills/<name>/workflow.md` and the
   deterministic engine under `scripts/<name>/`.
2. In that skill folder, point `SKILL.md` and `codex/SKILL.md` at the same
   workflow. Limit the differences to arguments, preflight, paths and
   permissions. Add `./skills/<name>/codex/` to the `skills` array in
   `.codex-plugin/plugin.json`.
3. Set `disable-model-invocation: true` in Claude frontmatter and
   `policy.allow_implicit_invocation` to `false` in
   `codex/agents/openai.yaml`. Add an engine test and run `./scripts/check.sh`
   from the marketplace root. CI checks both skill sets, their shared
   references and matching plugin versions. No generation step is needed.

## License

MIT
