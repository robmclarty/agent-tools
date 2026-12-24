# Version workflow

A release takes three calls of the engine, with your words between the first and the second:

- `plan` has run already and never runs again. It checked everything, then wrote the new
  version and a changelog section that waits for its text. Use its one result.
- `finish` checks the section, runs the repo's own check, commits and tags.
- `push` sends what the config asks for.

`abort` takes the place of `finish` when a release is called off. Your entrypoint says how to
call the engine. It makes every commit, tag and push itself, so no git command that changes
anything is yours to run.

Branch on the plan's `mode`. All but `usage` have their steps below, under that name:

- `mode: "planned"` — every check passed, every configured version file has been rewritten
  to the new version, and the changelog has a section for it that waits for its text.
- `mode: "dry-run"` — nothing written: this is what the release would be.
- `mode: "tagged"` — the current version was released without a tag, and has it now.
- `mode: "confirm"` — nothing written: the engine has a question for the user.
- `mode: "repair-skew"` — non-authoritative files realigned to the current version.
- `mode: "init"` — nothing written; the JSON is a repo detection report.
- `mode: "doctor"` — nothing written: `findings` say where the config doesn't fit the repo.
- `mode: "usage"` — nothing written. Relay `message`, offer the arguments in `candidates`
  with the version each leads to (`patch` → `1.2.4`), and stop.
- `mode: "error"` — a check failed. "Steps — error" says what to do about each kind.

On `planned` the JSON states every fact of the release, so work none of them out again:

- `old`, `new`, `kind` (`release` or `prerelease`) and `tag`, which is null where the repo
  makes none.
- `since`, the commit of the previous release (null means initial release), and `commits`,
  the ones after it.
- `files[]`, every version file with its `old` version, `changed` and `skewed`.
- `changelog`, what was done to the file at its `path`: whether it `existed`, the `action`
  (`create`, `insert`, or `promote` when an Unreleased section became this release), the
  release's `heading` and the `line` it's on, and the `marker` that stands where text is
  still missing, or null.
- `format`, what a section is made of: `sections`, `sectionStyle` and `lead`.
- `voice`, prose from this repo to sound like: its `files`, each with its `text`, and the
  paths of any more in `unread`.
- `notes`, the repo's own words on releasing, from its `.claude/version.md`, or null.
- `next`, what comes after the commit: whether the config wants a `push`, and whether to
  `confirm` it with the user first.
- `settings`, the rest of the repo's config with defaults applied: the marker, the
  changelog's rules, the verify command and what to publish.

## Steps — planned

1. **Note any skew.** A file in `files[]` that is `skewed` was out of step and has been
   aligned as part of this release. Put that in the final report (it's a heads-up, not an
   error).

2. **Read the commits.** `commits` is what the release is made of, newest first, without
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

   **Read the subjects and bodies for a commit that says it in other words,** like
   `fix: … (BREAKING)`. It needs a major from 1.0.0 on, and before that a minor or what
   `semver.preOneBreaking` in the config says. When this version is less, call `abort`, show
   the commit and ask, as under "Steps — confirm". Don't ask for the first release, or once
   the user has passed `--allow-breaking`.

3. **Heed the repo's notes.** When `notes` is non-null it holds repo-specific workflow
   guidance (CI publish gates, why verify is skipped, etc.) that the config can't express.
   Fold it into the remaining steps, especially verify and publish.

4. **Write what the changelog section still needs.** The engine has put the section where it
   belongs, under a heading that CI finds the notes by. Edit only below that heading, and
   leave it, its place and the rest of the file as they are. `changelog.marker` says what is
   missing; replace that line with it. When it's null the engine has listed the commits
   itself, which is what this repo wants: change nothing and go on.

   **`<!-- version:draft -->`: write the body from `commits`,** in the sections that
   `format.sections` names, in that order. `format.sectionStyle` says how they look:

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
   that says it, ahead of the sections.

   **When `voice.files` has any, write in that register,** and not in that of the entries
   around yours, which earlier releases had a model write. A person wrote those files: read
   the ones in `voice.unread` too, and never edit one. Write it once, and don't go back over
   your own draft to improve its tone.

   Rules for the prose, regardless of style: group by impact, not by commit — collapse
   commits that together land one feature into one bullet; omit any section with no
   entries; one line per bullet; write for a reader who didn't follow the work
   ("Fixed flaky cache eviction under concurrent writes" beats "fixed bug in cache");
   reference commit hashes only when a line is genuinely ambiguous without one. If
   `since` is null, summarize the notable capabilities as they stand instead of listing all
   of history.

   **`<!-- version:review -->`: hold the entries above it against `commits`.** The repo
   writes its entries as it goes, so they are the release notes. Don't rewrite, reorder, or
   reword them. Add an entry only for a commit whose change no entry covers, in the
   subsection that fits (often `Internal` for tooling or docs), in the form that the
   entries there have. If every commit is covered, add nothing. When
   `settings.changelog.unreleased.reconcile` is `commits-win`, also drop an entry whose work
   the commits show to be reverted or replaced, and name each one you dropped when you print
   the section. Then delete the marker.

5. **Print the finished section back to the user** as a fenced `markdown` code block — the
   entire block, verbatim, as it now stands in the changelog. This is their one chance to
   read the prose in isolation before it's committed. Continue automatically after printing
   (no wait for confirmation); if the user wants changes, they'll interrupt. When
   `settings.changelog.review` is `pause`, wait here for their word or their edit instead.

   The repo's notes may ask for a change to another file, like a date in a roadmap. Make it
   only in a file that `settings.extraFiles` names.

6. **Call `finish`.** It checks the section, runs `settings.verify`, and commits and tags
   exactly the release's files. That check can take minutes: allow the call ten. Branch on
   its `mode`:

   - `finished` → the release is committed as `sha`, with its `tag` unless that is null.
     Continue.
   - `invalid_changelog` → nothing has changed. Mend each of the `problems` in the section and
     call `finish` again.
   - `verify_failed` → the release did not happen: its files are back as they were before
     `plan`. A file that the check itself wrote is still there. Show `command` and `tail`, and
     stop. The user fixes the cause and starts over.
   - `commit_failed` → a hook, or git itself, turned the commit down. Everything is staged and
     nothing is committed. Show `output` and stop. Once the user has fixed the cause, call
     `finish` again, or `abort` if they'd rather not. Never retry on your own, amend, or
     bypass a hook.
   - `error` → "Steps — error".

   **If the user calls the release off before that,** call `abort`. It puts the release's files
   back as they were before `plan` and answers `aborted`.

7. **Call `push`.** When `push.confirm` in the answer to `finish` is true, first tell the user
   exactly what the push triggers (use the notes from step 3 — e.g. a tag push that starts a
   CI npm publish) and ask; if they decline, stop here with the commit and the tag local. The
   engine sends the branch, then the tag, whichever the config asks for. Branch on its `mode`:

   - `pushed` → continue.
   - `push_skipped` → nothing had to be sent: the config asks for no push
     (`not_configured`), or there is no `origin` (`no_remote`). Continue.
   - `push_failed` → the commit and the tag are made and stay here. Show `step` and `output`.
     `push` can be called again once the cause is gone, and sends nothing twice. Never force
     a push or delete a tag to get past it.
     When `origin` has commits that this branch doesn't, tell the user how to go on: merge
     them, push the branch by hand, and then `push` sends the tag. A merge has more in it than
     the release, so `push` never sends one by itself. After a rebase the tag would be on a
     commit that the branch no longer has.
   - `error` → "Steps — error".

8. **Report.** Old version, new version (both from the plan), commit SHA, tag name (if
   any), number of commits summarized, any skew that was healed (from step 1), and
   push/publish status including any manual follow-up the notes describe (e.g. a CI
   approval step). End with every line of `push.follow_ups`.

## Steps — dry-run

The answer has every fact that `planned` has, and `section`: what the engine would put under
the release's heading. Nothing was written, so there is nothing to edit, finish or abort.

Tell the user what the release would be: `old` → `new`, its `tag`, each file that would
change, and whether it would be pushed. If a commit says in other words that it breaks
something and this version is less than that needs (step 2 above), say so: the release would
stop there.
Then print its section. Where that has a marker, draft the missing text as step 4 above says,
in your reply alone. Stop there: the release is an invocation of its own, the same arguments
without `--dry-run`.

## Steps — tagged

The user asked for a tag and no new version. The engine found the commit that released the
current one, `sha`, and gave it the `tag` it lacked. Report both, and show `section`, the
notes that CI finds for that tag. When it's null there are none, so say that.

Then go on with steps 7 and 8 above: `push` in this answer says what it says in the one to
`finish`. The report has one version in it and no commits to count.

## Steps — confirm

`reason` is `breaking`: the commits in `commits` say they break something, `new` is only a
`requested` bump from `old`, and such a change needs a `required` one. Nothing has been
written.

Show those commits and ask what the user wants: the `required` bump, or this version all the
same. Then stop. The answer is an invocation of its own: the same arguments with `required`
in place of the bump, or with `--allow-breaking` after them. `pre`, `release` and an exact
version have no bump to replace. For a candidate it's the `required` bump there, with `--pre`
and the candidate's name. For a release it's the exact version that this bump leads to: a
`minor` from 0.3.1-rc.2 is `0.4.0`, and a `major` from 1.3.0-rc.2 is `2.0.0`. Never choose
for them.

## Steps — repair-skew

The engine already realigned every version file to the authoritative current version
and left the changes uncommitted. Report per-file: which were skewed (`files[].skewed`,
with their `old`), which were rewritten (`changed`). If `changed_count` is 0, report
that nothing was out of step. Do **not** commit — the changes are for the user to
review. Suggest they inspect with `git diff` and commit however they see fit.

## Steps — init

The engine emitted a detection report: `existing`, `candidates`, `markers`, `changelog`,
`lockfiles` and `voice`. Your job: draft `.claude/version.json`, get it approved, write it.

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
     `discover` glob rules rather than static entries. `pyproject` and `info_plists` come
     with the `match` for a regex target, to use as it is. Then the `target` of each entry
     in `lockfiles` whose `manifest` is a target.
   - `marker`: `markers.last_v_commit` → `"v{version}"`; `last_chore_release` →
     `"chore: release {version}"`; a different *older* convention (e.g.
     `last_chore_bump`) → add it to `legacy`. `last_v_tag` present → `"tag": true`,
     and `"tagAuthoritative": true` when tags (not commit messages) are what mark
     releases — e.g. a tag-triggered publish workflow. No tag anywhere → `"tag": false`,
     and say so: a config that leaves it out makes tags.
   - `changelog.style` from the report's `changelog.heading`, the template of the headings
     in use: `## [{version}] - {date}` → `keep-a-changelog`; `## v{version} — {date}` →
     `sections`; `## {version}` → `flat`; any other → the nearest of these, and that
     template as the config's `heading`. `initial_heading` → `initialHeading`. Read the last
     few entries for the `sections` they have and how those look (`sectionStyle`).
   - `changelog.unreleased` in the report: `entries` → the repo writes them as it goes, and
     bumps will promote that section; say so when you propose the config. `empty` → the repo
     keeps an empty one, so set `unreleased.keepEmpty`.
   - `changelog.anchor` is what a workflow finds a release's notes by. The heading has to
     match its `pattern`: if it doesn't, CI misses the notes today, so say that.
   - `voice` names prose that the engine finds by itself, so it needs no key.
   - `verify`: only name a command you've confirmed exists (check package.json
     scripts); otherwise `null`.
   - `publish`: pushes require `markers.has_remote`; set `"confirm": true` whenever a
     push triggers external machinery (CI publish). Default everything to false when
     unsure — quieter is safer.

4. **Propose, then write.** Show the drafted JSON (and, if there's workflow prose that
   can't be declarative — CI approval gates, a reasoned "no verify needed" — a drafted
   `.claude/version.md`). On approval, write them. A config is a judgment, so the user signs
   off on it.

5. **Wrap up.** If a bespoke skill was migrated, recommend deleting its directory
   and offer to do it. Suggest `doctor` next, to hold the new config against the repo, then
   to commit the config, since a release starts from a clean tree, and `patch --dry-run`.
   Add `--repair-skew` if the version files disagree. Each is an invocation of its own.

## Steps — doctor

The engine held `.claude/version.json` against the repo and changed nothing. When there are no
`findings` the config fits: say so and stop.

Otherwise show each with its `id` and `message`, errors first. An `error` would stop a release
or send it out wrong. A `warning` lets one through, and something about it is likely not
meant. Then propose what settles them, as one change to the config where that will do, and
write it only once the user agrees.

A workflow under `.github/` is the user's to change. For a tag with a `-` in it, `npm publish`
wants `--tag next` and `gh release create` wants `--prerelease --latest=false`.

After a change suggest `doctor` again, as an invocation of its own.

## Steps — error

Nothing was changed, unless the message says that the release is committed: `plan` checks
everything before its first write, and what `finish` turns down it leaves as it was. Branch
on `error_type`:

- `dirty_tree` → a release commit must contain only the bump + changelog. Show the
  dirty files; suggest committing or stashing first; stop. If the message names a release
  that was never finished, offer to call `abort`, which puts its files back. If `finish`
  said it, the plan still stands: call `finish` again once the user has dealt with the files.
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
  keeps out. For `--tag-only`: no commit that says it released the current version, and
  picking one is up to the user. The tree was left untouched. Relay the message; stop.
- `prerelease_disabled` → the user asked for a release candidate, and this repo's config
  doesn't allow them. Relay the message; don't change the config on your own; stop.
- `no_plan`, `head_moved` → a later call found no release that fits the repository any more.
  Relay the message, which says what to do; stop.
- `runtime` → relay the message and stop. Don't speculate or retry.

In every error case: no edits, no git operations, no retry.

## When NOT to use this skill

- Nothing has changed since the last release — the engine stops with
  `nothing_to_release`.
- Editing an existing changelog entry, or tagging a version older than the current one —
  different, manual workflows.

## Edge cases

- **No prior release** (`since: null`): summarize capabilities as an initial release,
  don't enumerate all history.
- **A release after candidates**: `commits` holds everything since the last final release, so
  its section covers the whole cycle. The candidates' own sections stay as they are.
- **An Unreleased section** (`changelog.action` is `promote`): a release takes it over, and a
  candidate goes below it. A bespoke skill that drafted from commits may have hidden this
  habit; the engine's report, not the old skill's prose, says which case the repo is in.
- **Mixed changelog styles.** Old entries in a different format stay as they are; only
  the new section uses the configured one.
