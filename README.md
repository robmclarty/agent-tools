# robmclarty/agent-tools

![Sunrise over an island silhouette across the water](sunrise.jpg)

A Claude Code and OpenAI Codex plugin marketplace for [Rob McLarty](https://robmclarty.com)'s tools.
Larger plugins live in (and are versioned by) their own repository or npm
package and are only cataloged here; small utilities are hosted directly in
this repo under [`plugins/`](plugins/).

[jig](plugins/jig/) and [godot](plugins/godot/) support both platforms.
The other plugins currently run in Claude Code only. Both marketplaces are named `robmclarty`.

## Install

### Claude Code

Add the marketplace once, then install whichever plugins you want:

```shell
/plugin marketplace add robmclarty/agent-tools
/plugin install godot@robmclarty
/plugin install plumbbob@robmclarty
/plugin install jig@robmclarty
/plugin install ast-grep-rules@robmclarty
```

To update, run `claude plugin marketplace update robmclarty` and
`claude plugin update jig@robmclarty` in a terminal. Restart Claude Code.

### Codex CLI

Register the GitHub marketplace, then install the plugins you want.

```shell
codex plugin marketplace add robmclarty/agent-tools
codex plugin add godot@robmclarty
codex plugin add jig@robmclarty
```

Start a new session in your project. You can also select either plugin under
`robmclarty` in `/plugins` after registration. To refresh a GitHub install,
run `codex plugin marketplace upgrade robmclarty`, repeat the plugin add
command and start a new session.

| Task | Claude Code | Codex CLI |
|---|---|---|
| Set up a Godot project | `/godot:setup` | `$godot:setup` |
| Inspect Godot evidence | `/godot:doctor` | `$godot:doctor` |
| Rehearse a Godot scenario | `/godot:playtest` | `$godot:playtest` |
| Check a Godot data pack | `/godot:export` | `$godot:export` |
| Inspect a gameplay capture | `/godot:capture` | `$godot:capture` |
| Review Godot tool improvements | `/godot:learn` | `$godot:learn` |
| Commit | `/jig:commit auth` | `$jig:commit auth` |
| Configure releases | `/jig:version init` | `$jig:version init` |
| Release | `/jig:version patch` | `$jig:version patch` |

On both platforms, Jig reads the same `.claude/version.json` and optional `.claude/version.md`.
Claude preloads shell context using skill permissions. Codex runs the
preflight explicitly under its sandbox and approval settings.

## Plugins

| Plugin | Source | Description |
|--------|--------|-------------|
| `godot` | this repo ([plugins/godot](plugins/godot/)) | Inspect a game, rehearse player actions, probe a pack and review proposed changes using local run evidence. |
| `plumbbob` | npm (`plumbbob`) | Attention-first build process — driver skills + a CLI that keep you the decider; guidance, not enforcement. |
| `jig` | this repo (`plugins/jig`) | Guided per-repo workflows: `/jig:version` cuts a release from `.claude/version.json` and `/jig:commit` lands a conventional commit through a never-stage filter. User-invoked, script-backed skills only; nothing ambient. Run `/jig:version init` once per repo to generate the config. |
| `ast-grep-rules` | this repo (`plugins/ast-grep-rules`) | Adaptive structural lint for TypeScript — `/audit` finds conventions your docs state but no ast-grep rule enforces; a friction hook, `/lesson` and `/mine` feed the long tail; every rule lands with a passing test fixture. Run `/ast-grep-rules:init` once per repo. |

The marketplace `name` is `robmclarty`, so plugins install as `<plugin>@robmclarty`
regardless of this repository's name.

## Local development

Run `./scripts/check.sh` from this checkout (Bash, Git, jq, Node 22 or newer and Python 3).
Add `--check-sources` for CI's network checks. Try Claude Code with
`claude --plugin-dir "$PWD/plugins/jig"`. For Codex, use an isolated home:

```shell
(
  export CODEX_HOME="$(mktemp -d)"
  codex plugin marketplace add "$PWD"
  codex plugin list --marketplace robmclarty
  codex plugin add jig@robmclarty
)
```

The subshell leaves your usual configuration alone. For interactive tests,
start Codex inside it in a disposable Git repo. A fresh home can require
sign-in. Repeat the install after edits to refresh the cached copy.

## Adding a plugin

### Claude Code

Each entry in [`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json)
points at its own source:

- **npm** — for packages that need a build/bin (e.g. plumbbob ships a compiled CLI).
  `{ "source": "npm", "package": "<name>" }`
- **github** — for pure-skill plugins with no build step that warrant their own repo.
  Cloned verbatim, versioned by commit. `{ "source": "github", "repo": "owner/repo" }`
- **local path** — for small utilities hosted in this repo under `plugins/`.
  `"source": "./plugins/<name>"` (a relative-path string). If one outgrows this
  repo, promote it to its own repo and only the `source` changes.

The referenced package, repo, or directory must itself be a valid plugin
(a `.claude-plugin/plugin.json` plus `skills/`). The plugin's `name` — not this
marketplace's name — sets its command namespace (e.g. `/plumbbob:plan`).
[`scripts/validate-marketplace.sh`](scripts/validate-marketplace.sh) checks the
manifest structure (and local plugin layout) in CI.

### Codex

List the same package directory in
[`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json).
When both clients can use the same entrypoints, point the Codex manifest
at `./skills/`. When preflight differs, follow jig's layout. Put `workflow.md`
beside the Claude `SKILL.md` and list each `./skills/<name>/codex/` directory
in `.codex-plugin/plugin.json`. See [adding a jig skill](plugins/jig/README.md#adding-a-skill).
The validator checks catalog paths and requires both plugin manifests to
agree on identity, author, license and version. Update both versions together
when releasing that plugin. The catalog's `.claude/version.json` continues
to version the catalog independently.
