// What can stop a release, all of it asked before the first file is written.
//
// Each check returns when nothing is in the way and refuses when something is. The ones that
// ask a remote come last, and only where the config wants them. They read what the remote has
// and fetch nothing, so a refusal leaves the refs alone as well as the files.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ask_git, current_branch, git, has_remote } from './git.mjs';
import { refuse } from './refusal.mjs';
import { is_enough, parse_version, step_between } from './semver.mjs';
import { read_state } from './state.mjs';
import { read_target_version, resolve_targets } from './targets.mjs';

const NETWORK_TIMEOUT = 20_000;

// New files count, even for somebody whose git keeps quiet about them: `finish` would find
// them when the release is half made.
export function check_tree(root) {
  let status;
  try {
    status = git(root, ['status', '--porcelain', '--untracked-files=normal']).trimEnd();
  } catch (err) {
    refuse('runtime', `git status failed: ${err.message}`);
  }
  if (status === '') return;
  const state = read_state(root);
  const unfinished = state !== null && state.sha === undefined;
  refuse(
    'dirty_tree',
    `working tree is not clean — refusing to bump.\n` +
      `  a release commit must contain only the version bump + CHANGELOG.\n` +
      `  uncommitted changes:\n${status.split('\n').map((l) => `  ${l}`).join('\n')}` +
      (unfinished ? `\n  the release of ${state.new} was planned here and never finished. \`abort\` puts its files back.` : ''),
  );
}

// `branch` is the only one to release from, or null, and `is_pushed` says that the one the
// release is made on will be.
export function check_branch(root, branch, is_pushed) {
  const current = current_branch(root);
  if (branch !== null && current !== branch) {
    refuse('wrong_branch', `releases are made from \`${branch}\`, and this is ${current ? `\`${current}\`` : 'a detached HEAD'}.`);
  }
  if (is_pushed && current === null) {
    refuse('wrong_branch', 'the branch of a release is pushed here, and this is a detached HEAD.');
  }
}

export function check_driver(root, driver) {
  if (driver === null || existsSync(resolve(root, driver))) return;
  refuse('config', `driver script not found: ${driver}`);
}

// `git add` turns down a file that git ignores, and by then the release is half made.
export function check_ignored(root, paths) {
  const ignored = ask_git(root, ['check-ignore', '--', ...paths]);
  if (ignored === null) return;
  refuse('config', `git ignores what this release has to commit: ${ignored.split('\n').join(', ')}.`);
}

// To a CI that hasn't been told, a candidate's tag is one more release.
export function check_prerelease({ enabled }, is_wanted) {
  if (enabled || !is_wanted) return;
  refuse('prerelease_disabled', "this repository doesn't make release candidates. Set `semver.prerelease.enabled` in .claude/version.json once its CI handles their tags.");
}

function check_skew(skew, targets, versions) {
  if (skew === 'heal' || versions.every((version) => version === versions[0])) return;
  const lines = targets.map(({ rel }, i) => `  ${versions[i]}  ${rel}`);
  refuse('skew', `the version files disagree, and this repository's config says to stop then:\n${lines.join('\n')}`);
}

// Returns the version files and the versions they hold, in the same order.
export function check_versions(root, config) {
  const targets = resolve_targets(root, config);
  const versions = targets.map((target) => read_target_version(target));
  if (parse_version(versions[0]) === null) {
    refuse('config', `${targets[0].rel} holds ${versions[0]}, which isn't a semantic version.`);
  }
  check_skew(config.skew, targets, versions);
  return { targets, versions };
}

// `way_on` is for a release that is half made: what can still be done with it.
export function check_tag(root, tag, way_on = '') {
  const commit = ask_git(root, ['log', '-1', '--no-show-signature', '--format=%h %s', `refs/tags/${tag}`]);
  if (commit === null) return;
  refuse('tag_exists', `the tag ${tag} exists already, on ${commit}.${way_on}`);
}

// A release whose heading CI can't find goes out without its notes, and nothing says so.
export function check_anchor({ extract }, heading, anchor) {
  if (anchor.test(heading)) return;
  const cause = extract === null
    ? "it doesn't start with what `changelog.heading` has ahead of the date"
    : "`changelog.extract` doesn't match it";
  refuse('config', `CI wouldn't find a release's notes under "${heading}": ${cause}.`);
}

// CI takes a release's notes from the first heading that matches, so of two sections for one
// version only one is ever read.
export function check_heading(path, text, anchor) {
  if (text === null) return;
  const lines = text.split('\n');
  const at = lines.findIndex((line) => anchor.test(line));
  if (at === -1) return;
  refuse(
    'heading_exists',
    `${path} has a section for this version already, at line ${at + 1}: ${lines[at]}\n` +
      'If it was written ahead of the release, rename it to `## Unreleased` and commit that: the release then promotes it.',
  );
}

// ---------------------------------------------------------------- the remote

function ask_remote(root, remote, ref) {
  try {
    return execFileSync('git', ['ls-remote', '--', remote, ref], {
      cwd: root,
      encoding: 'utf8',
      timeout: NETWORK_TIMEOUT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }).trim();
  } catch (err) {
    return refuse('network', `couldn't ask ${remote} for ${ref}: ${err.stderr?.trim() || err.message}`);
  }
}

// `up_to_date` names a remote branch that this one has to contain, like `origin/main`.
function check_level(root, up_to_date) {
  if (up_to_date === null) return;
  const [remote, ...branch] = up_to_date.split('/');
  const [sha] = ask_remote(root, remote, `refs/heads/${branch.join('/')}`).split('\t');
  if (sha === '') {
    refuse('config', `\`preflight.upToDate\` is ${up_to_date}, and ${remote} has no branch \`${branch.join('/')}\`.`);
  }
  // A commit that was never fetched is one this branch doesn't contain, and git fails on it
  // the same way.
  if (ask_git(root, ['merge-base', '--is-ancestor', sha, 'HEAD']) !== null) return;
  refuse('behind_remote', `${up_to_date} has commits that this branch doesn't. Pull them first.`);
}

function check_remote_tag(root, tag) {
  if (!has_remote(root)) return;
  if (ask_remote(root, 'origin', `refs/tags/${tag}`) === '') return;
  refuse('tag_exists', `the tag ${tag} exists already on origin, though not here.`);
}

export function check_remote(root, { preflight, marker, publish }, tag) {
  check_level(root, preflight.upToDate);
  const asks_for_tag = preflight.remoteTagCheck === 'auto' ? publish.pushTag : preflight.remoteTagCheck;
  if (marker.tag && asks_for_tag) check_remote_tag(root, tag);
}

// ---------------------------------------------------------------- a breaking change

// What to ask when commits say they break something and the version doesn't say so. Null when
// there is nothing to ask. `last` is the last final release, null before the first.
export function breaking_question({ last, next, commits, pre_one }) {
  const breaking = commits.filter((commit) => commit.breaking);
  if (last === null || breaking.length === 0) return null;
  const required = last.major > 0 ? 'major' : pre_one;
  const requested = step_between(last, next);
  if (is_enough(requested, required)) return null;
  return { reason: 'breaking', required, requested, commits: breaking.map(({ sha, subject }) => ({ sha, subject })) };
}
