// Scratch repositories for the release engine's tests.
//
// The engine's work is git and files, so its tests run it as a child process in a real
// repository built for the purpose and read back what it left. Each repository sits in a
// directory of its own under os.tmpdir() and goes when its test ends. A remote is a bare
// repository beside it, so nothing a test pushes leaves the disk.
//
//   scratch_repo(t, {...})   build one: files, config, commits and tags
//   add_remote(root)         give it an origin that is level with it
//   release(cwd, ...args)    run the engine there and read its one JSON object
//   engine(cwd, ...args)     the same for `plan`, given what the user typed
//   bumped(root, ...args)    a bump that has to succeed, as the facts of a release
//   refused(cwd, ...args)    a run that has to stop, checked to have changed nothing
//   fill_section(root, plan, body)  the model's part: `body` where the plan left a marker
//   start_over(root)         put the tree back to the last commit, to run once more
//   fingerprint(root)        everything a refusal has to leave as it was

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The engine under test. The suites never name it, so a step that moves it changes this file
// and no expectation.
const ENGINE = fileURLToPath(new URL('../../release.mjs', import.meta.url));

const TMP = realpathSync(tmpdir());

// Git sees what a test sets up and nothing else: not the settings of whoever runs the
// tests, not the GIT_* variables a hook exports, and no repository above the scratch one.
export const ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  HOME: join(TMP, 'jig-no-home'),
  XDG_CONFIG_HOME: join(TMP, 'jig-no-home'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CEILING_DIRECTORIES: TMP,
  LC_ALL: 'C',
};

const GIT_CONFIG = `[user]
\tname = test
\temail = test@example.com
[gc]
\tauto = 0
[maintenance]
\tauto = false
`;

// Every git call a test makes happens a minute after the one before, so the newest commit
// is the last one made however fast the test runs.
let minutes = 0;
function next_minute() {
  minutes += 1;
  const date = `${Date.UTC(2026, 0, 1, 12) / 1000 + 60 * minutes} +0000`;
  return { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
}

export function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...ENV, ...next_minute() },
  }).trimEnd();
}

export function sha(root, ref = 'HEAD') {
  return git(root, 'rev-parse', `${ref}^{commit}`);
}

export function read(root, rel) {
  return readFileSync(join(root, rel), 'utf8');
}

// Write each `path: content`. An object becomes JSON the way npm writes it, and a script
// (a text that opens with `#!`) is made executable.
export function write(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const text = typeof content === 'string' ? content : json(content);
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
    if (text.startsWith('#!')) chmodSync(join(root, rel), 0o755);
  }
}

export function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

// One commit of everything in the tree, or an empty one. `tag` adds an annotated tag, which
// is what a release makes.
export function commit(root, subject, { body, files = {}, tag } = {}) {
  write(root, files);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--allow-empty', '-m', body ? `${subject}\n\n${body}` : subject);
  if (tag) git(root, 'tag', '-a', tag, '-m', tag);
}

// An empty directory of its own for one test.
export function scratch_dir(t) {
  const dir = mkdtempSync(join(TMP, 'jig-version-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A repository as somebody finds it when they type /version: `files` and `config` in its
// first commit, then `commits` in order. Each is a subject, or `{ subject, body, files, tag }`.
// Unless a test says otherwise, 1.2.3 is out and there is one fix to release.
export function scratch_repo(t, { files = {}, config, commits = ['v1.2.3', 'fix: repair search'] } = {}) {
  const root = join(scratch_dir(t), 'repo');
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main', '--template=');
  appendFileSync(join(root, '.git/config'), GIT_CONFIG);
  commit(root, 'feat: start', {
    files: { ...files, ...(config === undefined ? {} : { '.claude/version.json': config }) },
  });
  for (const each of commits) {
    if (typeof each === 'string') commit(root, each);
    else commit(root, each.subject, each);
  }
  return root;
}

// Back to the last commit, whatever a run left behind.
export function start_over(root) {
  git(root, 'reset', '-q', '--hard');
  git(root, 'clean', '-q', '-f', '-d');
}

// A bare repository as `origin`, holding every branch and tag the scratch one has.
export function add_remote(root) {
  const remote = join(dirname(root), 'origin.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', '--template=', remote);
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', '--all', 'origin');
  git(root, 'push', '-q', '--tags', 'origin');
  return remote;
}

// What the model does between `plan` and `finish`.
export function fill_section(root, { changelog: { path, marker } }, body) {
  const text = read(root, path);
  assert.ok(marker !== null && text.includes(marker), 'the changelog has no marker to fill');
  write(root, { [path]: text.replace(marker, () => body) });
}

// Every file's mode and bytes, what git says of HEAD, the index and the tree, every ref, and
// what is recorded of a release in progress.
export function fingerprint(root) {
  const files = {};
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${prefix}${entry.name}`;
      const path = join(dir, entry.name);
      if (rel === '.git') continue;
      if (entry.isDirectory()) {
        files[`${rel}/`] = 'directory';
        walk(path, `${rel}/`);
      } else {
        const bytes = entry.isSymbolicLink() ? readlinkSync(path) : readFileSync(path, 'latin1');
        files[rel] = `${lstatSync(path).mode.toString(8)} ${bytes}`;
      }
    }
  };
  walk(root, '');
  if (!existsSync(join(root, '.git'))) return { files };
  const state = resolve(root, git(root, 'rev-parse', '--git-path', 'version-release.json'));
  return {
    files,
    status: git(root, 'status', '--porcelain=v2', '--branch', '--untracked-files=all'),
    refs: git(root, 'for-each-ref', '--format=%(refname) %(objectname)'),
    state: existsSync(state) ? readFileSync(state, 'utf8') : null,
  };
}

// Run the engine. Its contract is one JSON object on stdout and nothing else, so anything
// that doesn't parse whole fails here, for every test.
export function release(cwd, ...args) {
  const run = spawnSync(process.execPath, [ENGINE, ...args], { cwd, encoding: 'utf8', env: ENV });
  try {
    return { status: run.status, out: JSON.parse(run.stdout) };
  } catch {
    return assert.fail(`expected one JSON object from ${args.join(' ')}, got:\n${run.stdout}${run.stderr}`);
  }
}

export function engine(cwd, ...args) {
  return release(cwd, 'plan', ...args);
}

// A bump that has to succeed, as the facts of a release.
//
// The engine's plan states most of them. workflow.md says how the rest follow from its
// settings, and that part is done here in its words, with the day left as `{date}`. The facts
// are what the v1 suites pin. A later contract may give them under other names: this reading
// follows it, and the expectations stay as they are.
export function bumped(root, ...args) {
  const { status, out } = engine(root, ...args);
  assert.equal(out.mode, 'planned', out.message);
  assert.equal(status, 0);
  const { marker, verify, publish, notes } = out.settings;
  return {
    old: out.old,
    new: out.new,
    since: out.since,
    files: out.files.map(({ rel, old, changed, skewed }) => ({ rel, old, changed, skewed })),
    subject: marker.commit.replace('{version}', out.new),
    tag: out.tag,
    heading: out.changelog.heading.replace(out.date, '{date}'),
    verify,
    push: { branch: publish.pushBranch, tag: publish.pushTag, confirm: publish.confirm },
    notes: notes === null ? null : read(root, notes),
  };
}

// The tracked files a run changed. The changelog is left out: v1 left it to the model.
export function changed_files(root) {
  return git(root, 'diff', '--name-only', 'HEAD').split('\n').filter((rel) => rel !== '' && rel !== 'CHANGELOG.md');
}

// A run that has to stop: why it did, once it's known to have left everything alone. The
// engine answers arguments that make no sense with a mode of their own, which counts as the
// type of the refusal here.
export function refused(cwd, ...args) {
  const before = fingerprint(cwd);
  const { status, out } = engine(cwd, ...args);
  assert.deepEqual(fingerprint(cwd), before, 'a run that stopped still changed something');
  if (out.mode === 'usage') return { status, type: 'usage', message: out.message };
  assert.equal(out.mode, 'error');
  return { status, type: out.error_type, message: out.message };
}
