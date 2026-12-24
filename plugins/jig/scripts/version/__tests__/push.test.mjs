// Tests for `push`: what goes to the remote, in what order, and what doesn't. The remote is a
// bare repository beside the scratch one.

import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import {
  add_remote, commit, engine, fill_section, fingerprint, git, read, refused, release, scratch_repo, sha, write,
} from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };
const BOTH = { pushBranch: true, pushTag: true };

function repo_with(t, publish, config = {}) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' } },
    config: { targets: [PACKAGE], publish, ...config },
  });
}

// Plan and finish 1.2.4. Returns what `finish` says.
function finished(root) {
  const { out } = engine(root, 'patch');
  assert.equal(out.mode, 'planned', out.message);
  fill_section(root, out, '- Search finds the last row.');
  const done = release(root, 'finish').out;
  assert.equal(done.mode, 'finished', done.message);
  return done;
}

function push(root) {
  const { status, out } = release(root, 'push');
  assert.equal(status, 0, out.message);
  return out;
}

const refs_of = (repo) => git(repo, 'for-each-ref', '--format=%(refname) %(objectname)').split('\n');
const on_remote = (remote, ref) => git(remote, 'rev-parse', `${ref}^{commit}`);

// Somebody else's commit, on top of whatever the remote has.
function push_from_elsewhere(root, remote) {
  const clone = `${root}-elsewhere`;
  git(root, 'clone', '-q', remote, clone);
  git(clone, '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', 'fix: order rows');
  git(clone, 'push', '-q', 'origin', 'main');
}

// A hook on the remote that writes down each ref it's sent, and turns down what `except` matches.
const recorder = (except = 'nothing') => `#!/bin/sh\ncase "$1" in ${except}) echo "$1 is protected" >&2; exit 1;; esac\necho "$1" >> received\n`;

// ---------------------------------------------------------------- what is sent

test('push sends the branch, then the tag, and forgets the release', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  write(remote, { 'hooks/update': recorder() });
  const { push: to_push } = finished(root);
  assert.deepEqual([to_push.branch, to_push.tag], [true, true]);
  assert.deepEqual(push(root), { mode: 'pushed', branch: 'main', tag: 'v1.2.4' });
  assert.equal(read(remote, 'received'), 'refs/heads/main\nrefs/tags/v1.2.4\n');
  assert.equal(on_remote(remote, 'main'), sha(root));
  assert.equal(on_remote(remote, 'v1.2.4'), sha(root));
  assert.equal(git(remote, 'cat-file', '-t', 'v1.2.4'), 'tag');
  assert.equal(fingerprint(root).state, null);
  assert.equal(push(root).error_type, 'no_plan');
});

test('a tag that goes alone takes its commit along and leaves the branch where it was', (t) => {
  const root = repo_with(t, { pushTag: true });
  const remote = add_remote(root);
  const before = on_remote(remote, 'main');
  finished(root);
  assert.deepEqual(push(root), { mode: 'pushed', branch: null, tag: 'v1.2.4' });
  assert.equal(on_remote(remote, 'main'), before);
  assert.equal(on_remote(remote, 'v1.2.4'), sha(root));
});

test('a release made on another branch goes to that branch', (t) => {
  const root = repo_with(t, { pushBranch: true });
  const remote = add_remote(root);
  const before = on_remote(remote, 'main');
  git(root, 'switch', '-q', '-c', 'release/1.x');
  finished(root);
  assert.deepEqual(push(root), { mode: 'pushed', branch: 'release/1.x', tag: null });
  assert.equal(on_remote(remote, 'release/1.x'), sha(root));
  assert.equal(on_remote(remote, 'main'), before);
});

test("a tag that the config keeps here stays, whatever git's own settings say", (t) => {
  const root = repo_with(t, { pushBranch: true });
  const remote = add_remote(root);
  git(root, 'config', 'push.followTags', 'true');
  finished(root);
  assert.equal(push(root).tag, null);
  assert.equal(git(remote, 'tag', '-l'), '');
});

test('work committed after the release stays here', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  const { sha: released } = finished(root);
  commit(root, 'feat: half of something');
  assert.equal(push(root).mode, 'pushed');
  assert.equal(on_remote(remote, 'main'), released);
});

test('a release goes out whatever is checked out by then', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  const { sha: released } = finished(root);
  git(root, 'switch', '-q', '-c', 'next', 'HEAD~1');
  assert.deepEqual(push(root), { mode: 'pushed', branch: 'main', tag: 'v1.2.4' });
  assert.equal(on_remote(remote, 'main'), released);
});

test('what goes out is what `finish` said, whatever config is checked out by then', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  const { sha: released } = finished(root);
  git(root, 'switch', '-q', '-c', 'next', 'HEAD~1');
  git(root, 'rm', '-q', '.claude/version.json');
  git(root, 'commit', '-q', '-m', 'chore: release some other way');
  assert.deepEqual(push(root), { mode: 'pushed', branch: 'main', tag: 'v1.2.4' });
  assert.equal(on_remote(remote, 'v1.2.4'), released);
});

test('a config that changes after `finish` counts once `finish` has read it', (t) => {
  const root = repo_with(t, {});
  const remote = add_remote(root);
  const { sha: released } = finished(root);
  write(root, { '.claude/version.json': { targets: [PACKAGE], publish: { pushTag: true } } });
  assert.equal(release(root, 'finish').out.push.tag, true);
  assert.deepEqual(push(root), { mode: 'pushed', branch: null, tag: 'v1.2.4' });
  assert.equal(on_remote(remote, 'v1.2.4'), released);
});

test('a release made on a detached HEAD goes out with its tag', (t) => {
  const root = repo_with(t, { pushTag: true });
  const remote = add_remote(root);
  git(root, 'switch', '-q', '--detach');
  const { sha: released } = finished(root);
  git(root, 'switch', '-q', 'main');
  assert.deepEqual(push(root), { mode: 'pushed', branch: null, tag: 'v1.2.4' });
  assert.equal(on_remote(remote, 'v1.2.4'), released);
});

// ---------------------------------------------------------------- nothing to send

const SKIPS = {
  not_configured: [{ confirm: true }, add_remote],
  no_remote: [{ ...BOTH, confirm: true }, () => {}],
};

for (const [reason, [publish, set_up]] of Object.entries(SKIPS)) {
  test(`push_skipped: ${reason} is an answer, not a failure, and nobody is asked first`, (t) => {
    const root = repo_with(t, publish);
    set_up(root);
    assert.equal(finished(root).push.confirm, false);
    assert.deepEqual(push(root), { mode: 'push_skipped', reason });
    assert.equal(fingerprint(root).state, null);
  });
}

test('the config says whether to ask before something is sent', (t) => {
  const root = repo_with(t, { pushTag: true, confirm: true });
  add_remote(root);
  assert.equal(finished(root).push.confirm, true);
});

test('the plan says what comes after the commit', (t) => {
  const next = (publish) => {
    const root = repo_with(t, publish);
    add_remote(root);
    return engine(root, 'patch').out.next;
  };
  assert.deepEqual(next({ confirm: true }), { push: false, confirm: false });
  assert.deepEqual(next({ pushBranch: true }), { push: true, confirm: false });
  assert.deepEqual(next({ pushTag: true, confirm: true }), { push: true, confirm: true });
});

// ---------------------------------------------------------------- failures

test('push_failed: a push that got halfway is completed by the next one, and nothing goes twice', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  write(remote, { 'hooks/update': recorder('refs/tags/*') });
  finished(root);
  const { mode, step, output } = push(root);
  assert.deepEqual({ mode, step }, { mode: 'push_failed', step: 'tag' });
  assert.match(output, /refs\/tags\/v1\.2\.4 is protected/);
  assert.equal(sha(root, 'v1.2.4'), sha(root), 'the tag stays here');
  write(remote, { 'hooks/update': recorder() });
  assert.equal(push(root).mode, 'pushed');
  assert.equal(read(remote, 'received'), 'refs/heads/main\nrefs/tags/v1.2.4\n');
});

test('push_failed: what is left goes out even when somebody has pushed on top of the release', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  write(remote, { 'hooks/update': recorder('refs/tags/*') });
  finished(root);
  assert.equal(push(root).step, 'tag');
  rmSync(`${remote}/hooks/update`);
  push_from_elsewhere(root, remote);
  const newest = on_remote(remote, 'main');
  assert.deepEqual(push(root), { mode: 'pushed', branch: 'main', tag: 'v1.2.4' });
  assert.equal(on_remote(remote, 'main'), newest);
  assert.equal(on_remote(remote, 'v1.2.4'), sha(root));
});

test('push_failed: a remote that has moved on is not overwritten, and gets no tag', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  push_from_elsewhere(root, remote);
  const before = refs_of(remote);
  finished(root);
  assert.equal(push(root).step, 'branch');
  assert.deepEqual(refs_of(remote), before);
});

// The way out that the workflow and the README tell of.
test('push_failed: once the remote is merged and the branch pushed by hand, the tag goes out', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  push_from_elsewhere(root, remote);
  const { sha: released } = finished(root);
  assert.equal(push(root).step, 'branch');
  git(root, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'main');
  assert.equal(push(root).step, 'branch', 'the merge is not the release, so it stays here');
  git(root, 'push', '-q', 'origin', 'main');
  write(remote, { 'hooks/update': recorder() });
  assert.deepEqual(push(root), { mode: 'pushed', branch: 'main', tag: 'v1.2.4' });
  assert.equal(read(remote, 'received'), 'refs/tags/v1.2.4\n');
  assert.equal(on_remote(remote, 'v1.2.4'), released);
});

test('push_failed: a remote that is gone', (t) => {
  const root = repo_with(t, { pushBranch: true });
  const remote = add_remote(root);
  finished(root);
  rmSync(remote, { recursive: true });
  const { mode, step, output } = push(root);
  assert.deepEqual({ mode, step }, { mode: 'push_failed', step: 'branch' });
  assert.match(output, /origin/);
});

// ---------------------------------------------------------------- what is not sent

test('no_plan: a release has to be finished before it is pushed', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  const before = refs_of(remote);
  assert.equal(push(root).error_type, 'no_plan');
  engine(root, 'patch');
  const { error_type, message } = push(root);
  assert.equal(error_type, 'no_plan');
  assert.match(message, /`finish` comes first/);
  assert.deepEqual(refs_of(remote), before);
});

const CHANGES_OF_MIND = {
  'the release commit was amended': (root) => git(root, 'commit', '-q', '--amend', '-m', 'v1.2.4, but better'),
  'the tag was moved': (root) => {
    commit(root, 'fix: order rows');
    git(root, 'tag', '-f', '-a', 'v1.2.4', '-m', 'v1.2.4');
  },
  'the tag was deleted': (root) => git(root, 'tag', '-d', 'v1.2.4'),
};

for (const [name, change] of Object.entries(CHANGES_OF_MIND)) {
  test(`head_moved: nothing is sent when ${name}`, (t) => {
    const root = repo_with(t, BOTH);
    const remote = add_remote(root);
    const before = refs_of(remote);
    finished(root);
    change(root);
    assert.equal(push(root).error_type, 'head_moved');
    assert.deepEqual(refs_of(remote), before);
  });
}

test('head_moved: a release that was rebased goes out once `--tag-only` has tagged it again', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  push_from_elsewhere(root, remote);
  finished(root);
  git(root, 'pull', '-q', '--rebase', 'origin', 'main');
  const { error_type, message } = push(root);
  assert.equal(error_type, 'head_moved');
  assert.match(message, /isn't on `main` any more.*rebased, delete the tag v1\.2\.4 .* 1\.2\.4 now with `--tag-only`/);
  git(root, 'tag', '-d', 'v1.2.4');
  assert.equal(engine(root, '--tag-only').out.sha, sha(root));
  assert.deepEqual(push(root), { mode: 'pushed', branch: 'main', tag: 'v1.2.4' });
  assert.equal(on_remote(remote, 'main'), sha(root));
  assert.equal(on_remote(remote, 'v1.2.4'), sha(root));
});

test('head_moved: without tags, a release that was rebased is pushed by hand', (t) => {
  const root = repo_with(t, { pushBranch: true }, { marker: { tag: false } });
  add_remote(root);
  finished(root);
  git(root, 'commit', '-q', '--amend', '-m', 'v1.2.4, but better');
  assert.match(push(root).message, /rebased, push the branch by hand/);
});

test('head_moved: a tag that is gone or moved is back on the release after `finish`', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  const { sha: released } = finished(root);
  for (const elsewhere of [false, true]) {
    git(root, 'tag', '-d', 'v1.2.4');
    if (elsewhere) git(root, 'tag', 'v1.2.4', 'HEAD~1');
    assert.match(push(root).message, /`finish` puts it back there once it's deleted/);
    if (elsewhere) git(root, 'tag', '-d', 'v1.2.4');
    assert.equal(release(root, 'finish').out.mode, 'finished');
  }
  assert.equal(push(root).mode, 'pushed');
  assert.equal(on_remote(remote, 'v1.2.4'), released);
});

test('wrong_branch: a detached HEAD has no branch to push, and the plan says so', (t) => {
  const root = repo_with(t, { pushBranch: true });
  git(root, 'switch', '-q', '--detach');
  const { type, message } = refused(root, 'patch');
  assert.equal(type, 'wrong_branch');
  assert.match(message, /detached HEAD/);
});
