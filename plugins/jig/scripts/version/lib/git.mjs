import { execFileSync } from 'node:child_process';

// Long histories come back whole: the default 1 MB would end a `git log` with an error.
const MAX_OUTPUT = 256 * 1024 * 1024;

export function git(root, args, opts = {}) {
  return execFileSync('git', args, {
    cwd: root,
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

export function find_repo_root() {
  return ask_git(process.cwd(), ['rev-parse', '--show-toplevel']);
}
