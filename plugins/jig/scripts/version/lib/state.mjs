// A release in progress, kept between the calls that make it up.
//
// `plan` records what it is about to change before it changes anything. `finish` goes on from
// that, and `abort` takes it back. The file sits in the git directory, so it never makes the
// tree dirty, and each worktree has its own.
//
//   head, branch       where the release started. `branch` is null on a detached HEAD
//   old, new, tag, date, subject
//   paths              the files that `plan` changed
//   extra              the ones that the config lets a release edit besides
//   sha                the release commit, once `finish` has made it
//   push               from then on, whether the `branch` and the `tag` are to be sent
//
// A release that was committed by hand and only gets a tag has its `branch`, `new`, `tag`,
// `date`, `sha` and `push`, which is what `push` needs.

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { normalize, resolve } from 'node:path';
import { changed_paths, git, restore_paths } from './git.mjs';

function state_file(root) {
  return resolve(root, git(root, ['rev-parse', '--git-path', 'version-release.json']).trim());
}

// Null when no release was planned here, or the last one is all done.
export function read_state(root) {
  const file = state_file(root);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

export function write_state(root, state) {
  writeFileSync(state_file(root), `${JSON.stringify(state, null, 2)}\n`);
}

export function clear_state(root) {
  rmSync(state_file(root), { force: true });
}

// Record a release and make its changes. If one of them fails they are all taken back: the
// tree was clean, so whatever has changed by then is part of it.
export function start_release(root, state, make_changes) {
  write_state(root, state);
  try {
    return make_changes();
  } catch (err) {
    restore_paths(root, changed_paths(root));
    clear_state(root);
    throw err;
  }
}

// The release's own changes in the tree, and everybody else's. A config may write a path as
// `./package.json`, which git never does.
export function sort_changes(root, { paths, extra }) {
  const its = [...paths, ...extra].map((path) => normalize(path));
  const is_own = (path) => its.includes(path);
  const changed = changed_paths(root);
  return { own: changed.filter(is_own), strays: changed.filter((path) => !is_own(path)) };
}

// What the release did change, once that's known: a driver says what it wrote when it has
// written it, and a file that held the new version already has nothing to commit.
export function record_changes(root, state, paths) {
  write_state(root, { ...state, paths: sort_changes(root, { paths, extra: [] }).own });
}

// Put the release's files back to the last commit and forget it. Returns what was put back.
export function undo_release(root, state) {
  const { own } = sort_changes(root, state);
  restore_paths(root, own);
  clear_state(root);
  return own;
}
