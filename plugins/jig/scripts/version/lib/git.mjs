import { execFileSync, spawnSync } from 'node:child_process';
import { rmSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Long histories come back whole: the default 1 MB would end a `git log` with an error.
const MAX_OUTPUT = 256 * 1024 * 1024;

// `git status` likes to write down the files' new times, and locks the index for it. Nothing here
// needs that, and somebody else who commits at that moment would be turned away. What has to
// write, like `git add`, takes its lock all the same.
const ENV = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };

export function git(root, args, opts = {}) {
  return execFileSync('git', args, {
    cwd: root,
    env: ENV,
    encoding: 'utf8',
    maxBuffer: MAX_OUTPUT,
    stdio: ['ignore', 'pipe', opts.quiet ? 'ignore' : 'pipe'],
  });
}

// The same, for a question whose answer may be no: null when git fails.
export function ask_git(root, args) {
  try {
    return git(root, args, { quiet: true }).trim();
  } catch {
    return null;
  }
}

// The end of what a command said, which is where it says what went wrong.
export function tail(text) {
  return text.trimEnd().split('\n').slice(-40).join('\n').slice(-4000);
}

// A git command that a hook, a remote or a missing setting may turn down. Null when it went
// through, or else the end of what was said.
export function attempt_git(root, args, options = {}) {
  const { status, signal, stdout, stderr, error } = spawnSync('git', args, {
    cwd: root, encoding: 'utf8', maxBuffer: Infinity, stdio: ['ignore', 'pipe', 'pipe'], ...options,
  });
  if (status === 0) return null;
  return tail(`${stdout}${stderr}${error ? error.message : ''}`) || `git ${args[0]} ended with ${status ?? signal}`;
}

// The branch that is checked out, or null on a detached HEAD.
export function current_branch(root) {
  return ask_git(root, ['symbolic-ref', '--short', 'HEAD']);
}

export function has_remote(root) {
  return ask_git(root, ['remote', 'get-url', 'origin']) !== null;
}

// Every path with a change in it, staged or not, new files included.
export function changed_paths(root) {
  const status = git(root, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all']);
  return status.split('\0').filter((entry) => entry !== '').map((entry) => entry.slice(3));
}

// The paths that a commit made now would take in.
export function staged_paths(root) {
  return git(root, ['diff', '--cached', '--name-only', '--no-renames', '-z']).split('\0').filter((path) => path !== '');
}

// Put these paths back to the last commit, staged or not. A file it doesn't have goes.
export function restore_paths(root, paths) {
  if (paths.length === 0) return;
  const on_paths = (...args) => git(root, ['--literal-pathspecs', ...args]);
  on_paths('reset', '-q', '--', ...paths);
  const held = on_paths('ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', ...paths).split('\0');
  const kept = paths.filter((path) => held.includes(path));
  if (kept.length > 0) on_paths('restore', '--', ...kept);
  for (const path of paths.filter((each) => !held.includes(each))) {
    rmSync(join(root, path), { force: true });
    remove_empty_folders(root, dirname(path));
  }
}

// Git keeps no empty folders, so one that is empty now came with the file that was in it.
function remove_empty_folders(root, folder) {
  if (folder === '.') return;
  try {
    rmdirSync(join(root, folder));
  } catch {
    return;
  }
  remove_empty_folders(root, dirname(folder));
}

export function find_repo_root() {
  return ask_git(process.cwd(), ['rev-parse', '--show-toplevel']);
}
