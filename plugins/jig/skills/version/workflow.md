# Version workflow

Use the single preflight result and the repository settings it contains. Never rerun the engine. Branch on mode:

- `mode: "planned"` — every check passed, and every configured version file has been
  rewritten to the new version.
- `mode: "confirm"` — nothing written: the engine has a question for the user.
- `mode: "repair-skew"` — non-authoritative files realigned to the current version.
- `mode: "init"` — nothing written; the JSON is a repo detection report.
- `mode: "usage"` — nothing written. Relay `message`, offer the arguments in `candidates`
  with the version each leads to (`patch` → `1.2.4`), and stop.
- `mode: "error"` — stop and follow the error instructions below.

On `planned` the JSON states every fact of the release, so work none of them out again:

- `old`, `new`, `kind` (`release` or `prerelease`) and `tag`, which is null where the repo
  makes none.
- `heading`, the changelog's heading for this release, finished, and `date`, its day.
- `since`, the commit of the previous release (null means initial release), and `commits`,
  the ones after it.
- `files[]`, every version file with its `old` version, `changed` and `skewed`.
- `changelog`, as it was found: its `path`, whether it `exists`, and whether its first `##`
  entry is an Unreleased section (`unreleased`: its `line`, `heading` and `has_entries`, or
  null).
- `format`, what a section is made of: `sections`, `sectionStyle` and `lead`.
- `settings`, the rest of the repo's config with defaults applied: the marker, the
  changelog's rules, the verify command, what to publish, and `notes` (path to a repo-local
  `.claude/version.md`, or null).

## Steps — planned

1. **Parse the engine JSON from preflight.** Branch on `mode`: `error` → "Steps —
   error"; `confirm` → "Steps — confirm"; `repair-skew` → "Steps — repair-skew"; `init` →
   "Steps — init"; `usage` → stop, as above; `planned` → continue.

2. **Note any skew.** A file in `files[]` that is `skewed` was out of step and has been
   aligned as part of this release. Put that in the final report (it's a heads-up, not an
   error).

3. **Read the commits.** `commits` is what the release is made of, newest first, without
   merges, earlier releases and what the config keeps out (`excluded` counts the last).
   Each has its `subject` and `body`, its `type` and `scope` where the subject is
   conventional, and `section_hint`, the section that type usually belongs in. The hint
   is a start: what the change means to a reader decides.

   - `truncated` is true → some bodies were cut or left out. `git show <sha>` has the
     whole of one that matters.
   - `omitted` is above 0 → that many of the oldest commits didn't fit. Read their
     subjects before drafting: `git log --no-merges --format='%h %s' <since>..HEAD`, or
     without the range when `since` is null.

   A `breaking` commit belongs near the top of the notes, with what a reader has to change.
   The engine marks one that says so in a set form, `feat!:` or a line that starts with
   `BREAKING CHANGE:`, and has asked already where the version was too small for it.

   **Read the bodies for a commit that says it in other words.** It needs a major from 1.0.0
   on, and before that a minor or what `semver.preOneBreaking` in the config says. When this
   version is less, `git restore` every path in `files[].rel`, show the commit and ask, as
   under "Steps — confirm". Don't ask for the first release, or once the user has passed
   `--allow-breaking`.

4. **Read the repo notes if present.** If `settings.notes` is non-null, read that file —
   it holds repo-specific workflow guidance (CI publish gates, why verify is skipped,
   etc.) that the config can't express. Fold it into the remaining steps, especially
   verify and publish.

5. **Write the changelog section.** Its first line is `heading`, exactly as given: CI finds
   the release's notes by it. What comes below depends on the Unreleased section.

   **If `kind` is `release`, `changelog.unreleased` is non-null and `has_entries` is true,
   promote it rather than drafting.** The repo writes its entries as it goes, so they are
   the release notes: the section is the Unreleased body as written. Don't rewrite, reorder,
   or reword existing entries. Compare `commits` against them, and add an entry only for a
   commit whose change no entry covers, in the subsection that fits (often `Internal` for
   tooling or docs), matching the existing entries' voice. If every commit is covered, add
   nothing. When `settings.changelog.unreleased.reconcile` is `commits-win`, also drop an
   entry whose work the commits show to be reverted or replaced, and name each one you
   dropped when you print the section.

   **Otherwise draft it from `commits`,** in the sections that `format.sections` names, in
   that order. `format.sectionStyle` says how they look:

   - `headings`:

     ```markdown
     ### Added

     - bullets
     ```

   - `labels`, one bullet for each entry:

     ```markdown
     - **Added:** what was added
     ```

   - `none`: bullets alone.

   When `format.lead` is `optional`, a release with one clear theme can open with a line
   that says it, between the heading and the sections.

   Rules for the prose, regardless of style: group by impact, not by commit — collapse
   commits that together land one feature into one bullet; omit any section with no
   entries; one line per bullet; write for a reader who didn't follow the work
   ("Fixed flaky cache eviction under concurrent writes" beats "fixed bug in cache");
   reference commit hashes only when a line is genuinely ambiguous without one. If
   `since` is null, summarize the notable capabilities as they stand instead of listing all
   of history.

   **Print the drafted (or promoted) section back to the user** as a fenced `markdown` code block —
   the entire block, verbatim, exactly as it will be added to the changelog. This is
   their one chance to read the prose in isolation before it's committed. Continue
   automatically after printing (no wait for confirmation); if the user wants changes,
   they'll interrupt. When `settings.changelog.review` is `pause`, wait here for their word
   or their edit instead.

6. **Update the changelog** at `changelog.path`. Leave older entries untouched even if they
   use a different format.

   - **A release with an Unreleased section** (`kind` is `release` and
     `changelog.unreleased` is non-null, with entries or without): replace that section in
     place. Its heading line becomes `heading`, and its body the section from step 5. When
     `settings.changelog.unreleased.keepEmpty` is true, put a fresh empty Unreleased
     heading, written like the old one, back above the release.
   - **Any other time the file exists:** insert the section above the first release heading,
     below the title, any preamble and an Unreleased section, which a `prerelease` leaves as
     it is.
   - **`changelog.exists` is false:** create the file as `settings.changelog.preamble`, a
     blank line and the section. The rollback in step 7 needs to know that you did.

   If `settings.changelog.linkRef` is set, add `[<new>]: <linkRef filled in>` directly above
   the previous version's link reference at the bottom of the file, or as the first one.

   The repo's notes may ask for a change to another file, like a date in a roadmap. Make it
   only in a file that `settings.extraFiles` names.

7. **Verify before staging** — only if `settings.verify` is non-null. Run it exactly as
   given. A `(version strings + changelog prose)` diff can only fail narrow checks like
   markdown lint or spelling, which is why the config names one command instead of the
   full test pipeline. If it exits 0, continue. If it fails, the release must not
   happen — roll the tree back so the user can fix and re-invoke cleanly:

   - `git restore` every path in `files[].rel`, and any of `settings.extraFiles` you changed.
   - The changelog: `git restore` it if it existed before step 6, `rm` it if step 6
     created it.
   - Show the failing output and stop without retrying.

8. **Stage exactly the released files, nothing else:** every `files[].rel`,
   `changelog.path`, and any of `settings.extraFiles` you changed. Then confirm via `git status --short` that nothing
   unexpected is staged — a release commit is not the place to sneak other changes in.
   If anything else appears, stop and hand it back to the user.

9. **Commit** with `settings.marker.commit`, `{version}` → the JSON's `new`, used
   literally. No extra prefix, no body — this exact message is the marker the engine
   looks for to find "the last release" on the next bump.

10. **Tag, if `tag` is non-null.** Annotated, name and message both `tag`:

    ```bash
    git tag -a "<tag>" -m "<tag>"
    ```

    If the tag already exists → stop and tell the user; never force-overwrite.

11. **Push, per `settings.publish`.** If both `pushTag` and `pushBranch` are false,
    skip. If `confirm` is true, first tell the user exactly what the push triggers
    (use the notes from step 4 — e.g. a tag push that starts a CI npm publish) and ask
    before proceeding; if they decline, stop here with the commit/tag local. Then:

    - `pushBranch`: `git push origin HEAD`
    - `pushTag`: `git push origin "<tag>"` (tag-only push also sends the commit it
      points to)

    If a push fails (network, auth): the local commit and tag exist — report the
    error, suggest re-running the push, and do not delete anything.

12. **Report.** Old version, new version (both from the JSON), commit SHA, tag name (if
    any), number of commits summarized, any skew that was healed (from step 2), and
    push/publish status including any manual follow-up the notes describe (e.g. a CI
    approval step). End with every line of `settings.publish.followUps`, `{version}` and
    `{tag}` filled in.

## Steps — confirm

`reason` is `breaking`: the commits in `commits` say they break something, `new` is only a
`requested` bump from `old`, and such a change needs a `required` one. Nothing has been
written.

Show those commits and ask what the user wants: the `required` bump, or this version all the
same. Then stop. The answer is an invocation of its own: the same arguments with `required`
in place of the bump, or with `--allow-breaking` after them. Never choose for them.

## Steps — repair-skew

The engine already realigned every version file to the authoritative current version
and left the changes uncommitted. Report per-file: which were skewed (`files[].skewed`,
with their `old`), which were rewritten (`changed`). If `changed_count` is 0, report
that nothing was out of step. Do **not** commit — the changes are for the user to
review. Suggest they inspect with `git diff` and commit however they see fit.

## Steps — init

The engine emitted a detection report (`existing`, `candidates`, `markers`). Your job:
draft `.claude/version.json`, get it approved, write it.

1. **Already configured?** If `existing.config` is `"valid"`, this repo is set up —
   read `.claude/version.json`, show it, ask what they want changed, and stop. If
   `"invalid"`, show the parse problem and propose a corrected file.

2. **Migrate the bespoke skill first.** If `existing.bespoke_skill` is non-null, read
   it — it encodes this repo's established conventions. Extract: which files it bumps,
   the release commit message format, legacy marker patterns worth keeping (so the
   changelog range survives the migration), the changelog style, any verify command,
   and tag/push/CI behavior. These take precedence over generic inference.

3. **Otherwise infer from the detection report:**
   - `targets`: first entry = the authoritative version file. Prefer `package_json`;
     `plugin_json` becomes a secondary force-written target; `marketplace_json` →
     `.claude-plugin/marketplace.json` with key `metadata.version`;
     `version_constants` → regex targets (build the `match` literal from the reported
     line, replacing the version with `{semver}`). `package_manifests`/`version_ts` →
     `discover` glob rules rather than static entries.
   - `marker`: `markers.last_v_commit` → `"v{version}"`; `last_chore_release` →
     `"chore: release {version}"`; a different *older* convention (e.g.
     `last_chore_bump`) → add it to `legacy`. `last_v_tag` present → `"tag": true`,
     and `"tagAuthoritative": true` when tags (not commit messages) are what mark
     releases — e.g. a tag-triggered publish workflow. No tag anywhere → `"tag": false`,
     and say so: a config that leaves it out makes tags.
   - `changelog.style` from `existing.changelog.first_release_heading` (the first `##`
     heading that isn't an Unreleased section): `## [` → `keep-a-changelog`; `## v`
     with a date → `sections`; bare `## X.Y.Z` → `flat`; any other shape → the nearest
     of these and a `heading` of its own, like `"## {version} — {date}"`. If
     `existing.changelog.unreleased` is true, the repo writes entries as it goes, and
     bumps will promote that section; say so when you propose the config.
   - `verify`: only name a command you've confirmed exists (check package.json
     scripts); otherwise `null`.
   - `publish`: pushes require `markers.has_remote`; set `"confirm": true` whenever a
     push triggers external machinery (CI publish). Default everything to false when
     unsure — quieter is safer.

4. **Propose, then write.** Show the drafted JSON (and, if there's workflow prose that
   can't be declarative — CI approval gates, a reasoned "no verify needed" — a drafted
   `.claude/version.md`). On approval, write them. This is the one interactive step in
   the plugin: config generation is judgment, so the user signs off.

5. **Wrap up.** If a bespoke skill was migrated, recommend deleting its directory
   and offer to do it. Suggest the first patch release or, if needed, a separate
   `--repair-skew` invocation (it can rewrite files).

## Steps — error

Every check runs before the first write, so nothing was changed, unless a driver or a write
failed halfway. Say so for those failures. Branch on `error_type`:

- `dirty_tree` → a release commit must contain only the bump + changelog. Show the
  dirty files; suggest committing or stashing first; stop.
- `config` → no `.claude/version.json`, one that makes no sense, or a version file that
  doesn't hold a version where the config says. The tree was left untouched. Relay the
  message, which names the key or the file; suggest the version skill with `init` only
  when there is no config yet; stop.
- `wrong_branch`, `behind_remote` → relay the message. The user switches branch or pulls;
  stop.
- `skew` → the version files disagree, and this repo's config says to stop then. Relay the
  list; suggest a separate `--repair-skew` invocation, or a fix by hand; stop.
- `tag_exists`, `heading_exists` → this version is out already, or somebody started it. Relay
  the message. Never delete a tag or a section to get past it; stop.
- `network` → the remote didn't answer. Relay the message; stop.
- `nothing_to_release` → no commit since the last release, or only ones that the config
  keeps out. The tree was left untouched. Relay the message; stop.
- `prerelease_disabled` → the user asked for a release candidate, and this repo's config
  doesn't allow them. Relay the message; don't change the config on your own; stop.
- `runtime` → relay the message and stop. Don't speculate or retry.

In every error case: no edits, no git operations, no retry.

## When NOT to use this skill

- Nothing has changed since the last release — the engine stops with
  `nothing_to_release`.
- Editing an existing changelog entry or retro-tagging an old commit — different,
  manual workflows.

## Edge cases

- **No prior release** (`since: null`): summarize capabilities as an initial release,
  don't enumerate all history.
- **An Unreleased section** (`changelog.unreleased` non-null): a release promotes it per
  step 5, and a candidate goes below it. A bespoke skill that drafted from commits may have
  hidden this habit; the engine's report, not the old skill's prose, says which case the
  repo is in.
- **Changelog exists but has no `# Changelog` heading.** Prepend the heading plus the
  new section; leave old content untouched.
- **Verify fails (step 7).** The rollback branches on whether the changelog existed
  before this run — that's why step 6 records it.
- **Mixed changelog styles.** Old entries in a different format stay as they are; only
  the new section uses the configured one.
