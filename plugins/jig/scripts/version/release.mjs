#!/usr/bin/env node
/**
 * Config-driven release engine — deterministic backend for the `/version` skill.
 *
 * Generalizes the gen-3 bump scripts (ridgeline, fascicle, weft) into one engine
 * driven by a per-repo `.claude/version.json`. Run as `release.mjs plan` followed by
 * raw arguments matching the skill's `$ARGUMENTS`:
 *
 *   patch | minor | major     → the next release
 *     [--pre <name>]          → the first candidate for it, like 1.2.0-rc.1
 *   pre [<name>]              → the next candidate
 *   release                   → the release that the candidates were for
 *   --repair-skew             → force-align every target to the authoritative
 *                               version without bumping; changes stay uncommitted
 *   init                      → no writes; sniff the repo and emit a detection
 *                               report the skill uses to draft the config
 *
 * Pre-flight (bump mode only): the working tree must be clean — a release
 * commit must contain only the bump + CHANGELOG; mixing in WIP is the bug
 * we're refusing to ship.
 *
 * Always emits exactly one JSON object to stdout — the skill consumes this
 * directly. The `mode` field tells the caller what happened:
 *
 *   { mode: 'bump',        old, new, since, since_kind, files: [...], changed_count, skew_healed,
 *                          changelog, settings, excluded, omitted, truncated, commits: [...] }
 *   { mode: 'repair-skew', old, new,        files: [...], changed_count, settings }
 *   { mode: 'init',        root, existing, candidates, markers }
 *   { mode: 'usage',       message, candidates }
 *   { mode: 'error',       error_type, message }
 *
 * `usage` means the arguments make no sense here. Its `candidates` are the ones that would,
 * each with the version it leads to.
 *
 * `since` on a successful bump is the SHA of the previous release, and `since_kind`
 * says whether a `tag` or a `commit` subject showed it. The newest one by version
 * counts: before a candidate a release of any kind, before a final release the last
 * final one. Null means no prior release (initial release).
 *
 * `commits` are the ones since then, for the changelog: newest first, each with its
 * `sha`, `type`, `scope`, `breaking`, `subject`, `body` and `section_hint`. `excluded`
 * counts the ones that `range.exclude` keeps out. `truncated` says that a body was cut
 * for length, and `omitted` counts the oldest commits when even the subjects are too
 * many. With nothing to list there is nothing to release, and the bump stops.
 *
 * `changelog` on a successful bump says whether the configured changelog
 * exists and whether its first `##` entry is an Unreleased section
 * (`## Unreleased` or keep-a-changelog's `## [Unreleased]`). When it is, the
 * skill promotes that section to the release instead of drafting a new one
 * from commit subjects, since a repo that keeps one writes its entries as it
 * goes.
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
import { read_changelog } from './lib/changelog.mjs';
import { load_config, settings_for } from './lib/config.mjs';
import { check_clean_tree, find_repo_root } from './lib/git.mjs';
import { detect_repo } from './lib/init.mjs';
import { previous_release } from './lib/markers.mjs';
import { fit_range, read_range } from './lib/range.mjs';
import { refuse } from './lib/refusal.mjs';
import { next_version, parse_version } from './lib/semver.mjs';
import { read_target_version, resolve_targets, run_driver, write_target_version } from './lib/targets.mjs';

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

function plan_bump(root, request) {
  const tree = check_clean_tree(root);
  if (!tree.ok) {
    if (tree.runtime_error) refuse('runtime', tree.runtime_error);
    const lines = tree.dirty_files.map((l) => `  ${l}`).join('\n');
    refuse(
      'dirty_tree',
      `working tree is not clean — refusing to bump.\n` +
        `  a release commit must contain only the version bump + CHANGELOG.\n` +
        `  uncommitted changes:\n${lines}`,
    );
  }

  const config = load_config(root);
  const { prerelease } = config.semver;
  if ((request.pre !== undefined || request.release) && !prerelease.enabled) {
    refuse('prerelease_disabled', "this repository doesn't make release candidates. Set `semver.prerelease.enabled` in .claude/version.json once its CI handles their tags.");
  }
  const targets = resolve_targets(root, config);
  // Read every target before writing any: a target that fails to parse or
  // match must abort the bump with the tree untouched, not half-rewritten.
  const olds = targets.map((t) => read_target_version(t));
  const current = olds[0];
  if (parse_version(current) === null) {
    refuse('config', `${targets[0].rel} holds ${current}, which isn't a semantic version.`);
  }
  const { version: next, error } = next_version(current, request, prerelease);
  if (error) return usage(root, error);
  const since = previous_release(root, config.marker, parse_version(next));
  const { commits, excluded } = read_range(root, since?.sha ?? null, config);
  if (commits.length === 0) {
    const start = since ? `the last one (${since.sha.slice(0, 9)})` : 'the first commit';
    const kept_out = excluded > 0 ? ` Commits kept out by \`range.exclude\`: ${excluded}.` : '';
    refuse('nothing_to_release', `there is nothing to release since ${start}.${kept_out}`);
  }

  let files;
  if (config.driver) {
    files = [
      { rel: targets[0].rel, kind: targets[0].type, old: current, changed: write_target_version(targets[0], next), skewed: false },
      ...run_driver(root, config.driver, next),
    ];
  } else {
    files = targets.map((t, i) => ({
      rel: t.rel,
      kind: t.type,
      old: olds[i],
      changed: write_target_version(t, next),
      // Non-authoritative files are force-written to `next` regardless
      // (plumbbob-style self-healing); skew is reported, not fatal, so the
      // skill can surface it in its final report.
      skewed: !t.authoritative && olds[i] !== current,
    }));
  }

  return {
    mode: 'bump',
    old: current,
    new: next,
    since: since?.sha ?? null,
    since_kind: since?.kind ?? null,
    files,
    changed_count: files.filter((f) => f.changed).length,
    skew_healed: files.filter((f) => f.skewed).map((f) => f.rel),
    changelog: read_changelog(root, config.changelog),
    settings: settings_for(root, config),
    // Last, since the list can be long.
    excluded,
    ...fit_range(commits),
  };
}

function repair_skew(root) {
  // No clean-tree requirement: repair is a recovery action and leaves its
  // changes uncommitted for review.
  const config = load_config(root);
  const targets = resolve_targets(root, config);
  const olds = targets.map((t) => read_target_version(t));
  const current = olds[0];

  let files;
  if (config.driver) {
    files = [
      { rel: targets[0].rel, kind: targets[0].type, old: current, changed: false, skewed: false },
      ...run_driver(root, config.driver, current),
    ];
  } else {
    files = targets.map((t, i) => ({
      rel: t.rel,
      kind: t.type,
      old: olds[i],
      changed: write_target_version(t, current),
      skewed: !t.authoritative && olds[i] !== current,
    }));
  }

  return {
    mode: 'repair-skew',
    old: current,
    new: current,
    files,
    changed_count: files.filter((f) => f.changed).length,
    settings: settings_for(root, config),
  };
}

function plan(args) {
  const root = find_repo_root();
  if (!root) refuse('runtime', 'not inside a git repository.');

  const { error, mode, request } = parse_args(args);
  if (error) return usage(root, error);
  if (mode === 'init') return detect_repo(root);
  if (mode === 'repair-skew') return repair_skew(root);
  return plan_bump(root, request);
}

function run([verb, ...args]) {
  if (verb === 'plan') return plan(args);
  return { mode: 'usage', message: `unknown command: ${verb ?? '(none)'} (expected \`plan\`, then the release arguments)`, candidates: {} };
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
