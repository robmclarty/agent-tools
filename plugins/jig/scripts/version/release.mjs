#!/usr/bin/env node
/**
 * Config-driven release engine — deterministic backend for the `/version` skill.
 *
 * Generalizes the gen-3 bump scripts (ridgeline, fascicle, weft) into one engine
 * driven by a per-repo `.claude/version.json`. A release takes these calls, with the
 * model's words for the changelog between the first and the second:
 *
 *   plan <arguments>   check everything, write the versions and an empty section
 *   finish             check the section, run `verify`, commit and tag
 *   push               send the branch and the tag, whichever the config asks for
 *   abort              instead of `finish`: put the release's files back
 *
 * The arguments of `plan` are the skill's raw `$ARGUMENTS`:
 *
 *   patch | minor | major     → the next release
 *     [--pre <name>]          → the first candidate for it, like 1.2.0-rc.1
 *   pre [<name>]              → the next candidate
 *   release                   → the release that the candidates were for
 *   1.4.0                     → that version, when it comes after the current one
 *     [--allow-breaking]      → with any of these: the user knows that a commit breaks
 *                               something and wants this version all the same
 *     [--dry-run]             → with any of these: every check and every fact, no writes
 *   --tag-only                → no bump: tag the current version's release, for one that
 *                               was committed by hand
 *   --repair-skew             → force-align every target to the authoritative
 *                               version without bumping; changes stay uncommitted
 *   init                      → no writes; sniff the repo and emit a detection
 *                               report the skill uses to draft the config
 *   doctor                    → no writes; hold the config against the repo
 *
 * Whatever can stop a release is checked before the first file is written:
 * the tree, the branch and what the remote has, the version files, the tag and
 * the changelog heading, and that there is something to release. Every answer
 * to `plan` but `planned`, `tagged` and `repair-skew` leaves the repository as it was.
 *
 * Always emits exactly one JSON object to stdout — the skill consumes this
 * directly. The `mode` field tells the caller what happened:
 *
 *   planned      the version files hold the new version and the changelog its section,
 *                and these are its facts: old, new, tag, kind, date, since,
 *                since_kind, files, changelog, format, voice, notes, next,
 *                settings, excluded, omitted, truncated, commits
 *   dry-run      the same facts, with nothing written, and the `section` as the engine would
 *                leave it. A driver isn't run, so of the files it writes none is listed
 *   tagged       the current version's release has its tag, and `push` can go on from there:
 *                sha, tag, section, push, all as in `finished`
 *   confirm      a question for the user: the version is only a `requested` bump, and
 *                `commits` that break something need a `required` one:
 *                reason, required, requested, commits, old, new
 *   usage        the arguments make no sense here, and `candidates` are the ones that
 *                would, each with the version it leads to: message, candidates
 *   repair-skew  old, new, files, changed_count, settings
 *   init         root, existing, candidates, markers, and what the files say for a config:
 *                changelog (the `heading` its releases have, the `initial_heading` where the
 *                first has its own, `unreleased`, which is `empty`, `entries` or null, and
 *                the `anchor` CI finds the notes by), lockfiles (the targets they need), voice
 *   doctor       findings, each with its `id`, its `severity` (`error` or `warning`) and a
 *                `message`. None means that the config fits the repository
 *   error        error_type, message
 *
 * and to the other calls:
 *
 *   finished           the release is committed and tagged: sha, tag, section (the notes
 *                      as CI will find them), push (what is left to push, whether to ask
 *                      first, and the config's follow_ups)
 *   invalid_changelog  nothing is changed. `finish` can run again once the problems are
 *                      gone: problems
 *   verify_failed      the release's files are back as they were: command, exit, tail
 *   commit_failed      a hook, or git itself, turned the commit down. Everything is still
 *                      staged, for `finish` or `abort`: output
 *   pushed             the `branch` and the `tag` that origin has now, null for one that the
 *                      config keeps here
 *   push_skipped       nothing was sent. The `reason` is `not_configured` or `no_remote`
 *   push_failed        the `step` that failed, `branch` or `tag`, and its `output`. `push` can
 *                      run again
 *   aborted            the release's files are back as they were: old, new, restored
 *
 * In a plan, `tag` is null for a repository that makes none, and `kind` is `release`
 * or `prerelease`.
 *
 * `since` is the commit of the previous release, and `since_kind` says whether a
 * `tag` or a `commit` subject showed it. The newest one by version counts: before a
 * candidate a release of any kind, before a final release the last final one. Null
 * means no prior release (initial release).
 *
 * `commits` are the ones since then, for the changelog: newest first, each with its
 * `sha`, `type`, `scope`, `breaking`, `subject`, `body` and `section_hint`. `excluded`
 * counts the ones that `range.exclude` keeps out. `truncated` says that a body was cut
 * for length, and `omitted` counts the oldest commits when even the subjects are too
 * many.
 *
 * `changelog` says what was done to the file at `path`, and whether it `existed`. The
 * `action` is `create`, `insert`, or `promote` when the first `##` entry was an
 * Unreleased section (`## Unreleased` or keep-a-changelog's `## [Unreleased]`): that
 * section is the release then, since a repo that keeps one writes its entries as it
 * goes. `heading` is on `line`, and CI finds the notes by it. `marker` is the line to
 * replace with what is still missing, or null when the engine wrote the body itself.
 * `format` is what a drafted section is made of.
 *
 * `next` says what comes after the commit: whether the config wants a `push`, and whether
 * to `confirm` it with the user first.
 *
 * `voice` holds prose that a person wrote, for the model to sound like: the `files` found
 * at `source`, and in `unread` the paths of those that were too much to carry. `notes` is
 * the text of `.claude/version.md`, or null.
 *
 * Version targets come from config:
 *   targets[]  — static; the FIRST entry is authoritative (read from), the rest
 *                are force-written (self-healing skew, reported per-file)
 *   discover[] — glob rules; matching files join the lockstep set (a file that
 *                exists but doesn't match its declared pattern fails loudly —
 *                existing declares intent to participate)
 *   driver     — escape hatch: a repo-local script that receives the new version
 *                as argv[1], performs all writes, prints changed paths (one per
 *                line), exits non-zero on failure. targets[0] is still required
 *                as the read-only authoritative source.
 *
 * Exit codes:
 *   0  script ran to completion — including expected failures (dirty_tree,
 *      usage, config). The JSON's `mode` signals success vs. failure. Non-zero
 *      would make the slash-command preflight swallow stdout and never hand
 *      control to the skill body, hiding the error from the user.
 *   2  unexpected runtime crash — JSON still on stdout if possible
 */

import { parse_args } from './lib/args.mjs';
import {
  add_reference, extract_section, heading_anchor, list_commits, place_section, read_changelog, render_heading, today,
  write_changelog,
} from './lib/changelog.mjs';
import { load_config, read_notes, settings_for } from './lib/config.mjs';
import { diagnose } from './lib/doctor.mjs';
import { abort, finish, tag_only } from './lib/finish.mjs';
import { current_branch, find_repo_root, git } from './lib/git.mjs';
import { detect_repo } from './lib/init.mjs';
import { previous_release } from './lib/markers.mjs';
import {
  breaking_question, check_anchor, check_branch, check_driver, check_heading, check_ignored, check_prerelease,
  check_remote, check_tag, check_tree, check_versions,
} from './lib/preflight.mjs';
import { push, push_ahead } from './lib/push.mjs';
import { fit_range, read_range } from './lib/range.mjs';
import { refuse } from './lib/refusal.mjs';
import { is_prerelease, next_version, parse_version } from './lib/semver.mjs';
import { record_changes, start_release } from './lib/state.mjs';
import { changes_target, read_target_version, resolve_targets, run_driver, write_target_version } from './lib/targets.mjs';
import { fill } from './lib/text.mjs';
import { NO_VOICE, read_voice } from './lib/voice.mjs';

// The arguments that would work now, each with the version it leads to, so that nobody has to
// work it out to offer them. Without a config that loads there are none, and the message the
// user came for goes out all the same.
function candidates_for(root) {
  try {
    const { targets, semver } = load_config(root);
    const [first] = resolve_targets(root, { targets: targets.slice(0, 1), discover: [] });
    const current = read_target_version(first);
    const requests = {
      patch: { bump: 'patch' },
      minor: { bump: 'minor' },
      major: { bump: 'major' },
      ...(semver.prerelease.enabled ? { pre: { pre: null }, release: { release: true } } : {}),
    };
    return Object.fromEntries(Object.entries(requests)
      .map(([form, request]) => [form, next_version(current, request, semver.prerelease).version])
      .filter(([, version]) => version !== undefined));
  } catch {
    return {};
  }
}

function usage(root, message) {
  return { mode: 'usage', message, candidates: candidates_for(root) };
}

// Whether a request makes a release candidate, or the release that some were for.
function is_about_candidates({ pre, release, exact = '' }) {
  const version = parse_version(exact);
  return pre !== undefined || release || (version !== null && is_prerelease(version));
}

function plan_release(root, request, { allow_breaking, dry_run }) {
  check_tree(root);
  const config = load_config(root);
  const { marker, preflight, publish, changelog, semver } = config;
  check_prerelease(semver.prerelease, is_about_candidates(request));
  check_branch(root, preflight.branch, publish.pushBranch);
  check_driver(root, config.driver);

  const { targets, versions: olds } = check_versions(root, config);
  const [current] = olds;
  const paths = [...targets.map(({ rel }) => rel), changelog.path];
  check_ignored(root, paths);

  const { version: next, error } = next_version(current, request, semver.prerelease);
  if (error) return usage(root, error);
  const version = parse_version(next);
  const kind = is_prerelease(version) ? 'prerelease' : 'release';
  const tag = fill(marker.tagName, { version: next });
  if (marker.tag) check_tag(root, tag);

  const since = previous_release(root, marker, version);
  const values = { version: next, tag, date: today(changelog) };
  const heading = render_heading(changelog, values, since === null);
  const anchor = heading_anchor(changelog, values);
  check_anchor(changelog, heading, anchor);
  const existing = read_changelog(root, changelog.path);
  check_heading(changelog.path, existing, anchor);

  const { commits, excluded } = read_range(root, since?.sha ?? null, config);
  if (commits.length === 0) {
    const start = since ? `the last one (${since.sha.slice(0, 9)})` : 'the first commit';
    const kept_out = excluded > 0 ? ` Commits kept out by \`range.exclude\`: ${excluded}.` : '';
    refuse('nothing_to_release', `there is nothing to release since ${start}.${kept_out}`);
  }

  check_remote(root, config, tag);

  // A candidate is measured against the last final release, like the release it's for.
  const last = kind === 'prerelease' ? previous_release(root, marker, { ...version, pre: [] }) : since;
  const question = breaking_question({ last: last?.version ?? null, next: version, commits, pre_one: semver.preOneBreaking });
  if (question !== null && !allow_breaking) return { mode: 'confirm', ...question, old: current, new: next };

  const body = changelog.draft === 'conventional' ? list_commits(commits, changelog) : null;
  const { text, ...section } = place_section(existing, { heading, kind, body }, changelog);
  const link = changelog.linkRef === null ? null : fill(changelog.linkRef, values);
  const voice = section.marker === null ? NO_VOICE : read_voice(root, changelog.voice);

  // Asked again, since a remote can take its time to answer.
  check_tree(root);
  const state = {
    head: git(root, ['rev-parse', 'HEAD']).trim(),
    branch: current_branch(root),
    old: current,
    new: next,
    tag: marker.tag ? tag : null,
    date: values.date,
    subject: fill(marker.commit, values),
    paths,
    extra: config.extraFiles,
  };
  const make_changes = () => {
    write_changelog(root, changelog.path, link === null ? text : add_reference(text, next, link));
    const written = write_versions(root, config, targets, olds, next);
    record_changes(root, state, [...written.map(({ rel }) => rel), changelog.path]);
    return written;
  };
  const files = dry_run ? preview_versions(config, targets, olds, next) : start_release(root, state, make_changes);
  const ahead = push_ahead(root, state, publish);

  return {
    mode: dry_run ? 'dry-run' : 'planned',
    old: current,
    new: next,
    tag: state.tag,
    kind,
    date: values.date,
    since: since?.sha ?? null,
    since_kind: since?.kind ?? null,
    files,
    changelog: { path: changelog.path, existed: existing !== null, heading, ...section },
    ...(dry_run ? { section: extract_section(text, anchor) } : {}),
    format: { sections: changelog.sections, sectionStyle: changelog.sectionStyle, lead: changelog.lead },
    voice,
    notes: read_notes(root),
    next: { push: ahead.branch || ahead.tag, confirm: ahead.confirm },
    settings: settings_for(root, config),
    // Last, since the list can be long.
    excluded,
    ...fit_range(commits),
  };
}

// What there is to say of each version file: what it held, whether it changes, and whether it
// was out of step with the first. `olds` are the versions the targets held. `change` says
// whether one changes, once it has made the change if that is its job. With a driver the
// engine only sees to the first.
function each_version({ driver }, targets, olds, version, change) {
  return (driver === null ? targets : targets.slice(0, 1))
    .map((t, i) => ({ rel: t.rel, old: olds[i], changed: change(t, version), skewed: olds[i] !== olds[0] }));
}

function preview_versions(config, targets, olds, version) {
  return each_version(config, targets, olds, version, changes_target);
}

// Bring every version file to `version`, or leave the rest to the repository's driver.
function write_versions(root, config, targets, olds, version) {
  const files = each_version(config, targets, olds, version, write_target_version);
  return config.driver === null ? files : [...files, ...run_driver(root, config.driver, version)];
}

function repair_skew(root) {
  // No clean-tree requirement: repair is a recovery action and leaves its
  // changes uncommitted for review.
  const config = load_config(root);
  check_driver(root, config.driver);
  const targets = resolve_targets(root, config);
  const olds = targets.map((t) => read_target_version(t));
  const files = write_versions(root, config, targets, olds, olds[0]);
  return {
    mode: 'repair-skew',
    old: olds[0],
    new: olds[0],
    files,
    changed_count: files.filter((f) => f.changed).length,
    settings: settings_for(root, config),
  };
}

function plan(root, args) {
  const { error, mode, request, ...flags } = parse_args(args);
  if (error) return usage(root, error);
  if (mode === 'init') return detect_repo(root);
  if (mode === 'doctor') return { mode: 'doctor', findings: diagnose(root) };
  if (mode === 'repair-skew') return repair_skew(root);
  if (mode === 'tag-only') return tag_only(root);
  return plan_release(root, request, flags);
}

const CALLS = { plan, finish, push, abort };

function run([verb = '', ...args]) {
  if (!Object.hasOwn(CALLS, verb) || (verb !== 'plan' && args.length > 0)) {
    const got = [verb, ...args].join(' ') || 'nothing';
    return { mode: 'usage', message: `expected \`plan\` and the release arguments, or \`finish\`, \`push\` or \`abort\` alone. Got ${got}.`, candidates: {} };
  }
  const root = find_repo_root();
  if (!root) refuse('runtime', 'not inside a git repository.');
  return CALLS[verb](root, args);
}

function emit(obj) {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
}

try {
  emit(run(process.argv.slice(2)));
} catch (err) {
  if (err.error_type) {
    emit({ mode: 'error', error_type: err.error_type, message: err.message });
  } else {
    // Set the code and let the process end by itself: `process.exit` would cut off
    // whatever a pipe hasn't taken yet.
    process.exitCode = 2;
    emit({ mode: 'error', error_type: 'runtime', message: err.stack ?? err.message });
  }
}
