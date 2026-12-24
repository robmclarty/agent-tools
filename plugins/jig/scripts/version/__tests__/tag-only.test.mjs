// Tests for `--tag-only`: the tag for a release that was committed by hand, where it goes, and
// that `push` takes it from there.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  add_remote, commit, engine, fingerprint, git, refused, release, scratch_repo, sha, write,
} from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };
const NOTES = '# Changelog\n\n## v1.2.3 — 2026-01-01\n\n- Export.\n\n## v1.2.2 — 2026-01-01\n\n- Start.\n';
const BY_HAND = ['v1.2.2', 'feat: add export', 'v1.2.3', 'fix: quote names'];

function repo_with(t, { version = '1.2.3', files, commits = BY_HAND, ...config } = {}) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version }, 'CHANGELOG.md': NOTES, ...files },
    config: { targets: [PACKAGE], ...config },
    commits,
  });
}

function tagged(root) {
  const { status, out } = engine(root, '--tag-only');
  assert.equal(out.mode, 'tagged', out.message);
  assert.equal(status, 0);
  return out;
}

// ---------------------------------------------------------------- where it goes

test('the tag goes on the commit that marks the current version, whatever came after it', (t) => {
  const root = repo_with(t, { publish: { followUps: ['Announce {tag}.'] } });
  const { files } = fingerprint(root);
  const released = sha(root, 'HEAD~1');
  assert.deepEqual(tagged(root), {
    mode: 'tagged',
    sha: released,
    tag: 'v1.2.3',
    section: '- Export.',
    push: { branch: false, tag: false, confirm: false, follow_ups: ['Announce v1.2.3.'] },
  });
  assert.equal(sha(root, 'v1.2.3'), released);
  assert.equal(git(root, 'cat-file', '-t', 'v1.2.3'), 'tag');
  assert.deepEqual(fingerprint(root).files, files);
});

test('of two commits for one version the newest counts, by the older convention as well', (t) => {
  const marker = { commit: 'chore: release {version}', legacy: ['v{version}'] };
  const again = repo_with(t, { commits: [...BY_HAND, 'v1.2.3', 'docs: explain export'] });
  assert.equal(tagged(again).sha, sha(again, 'HEAD~1'));
  const older = repo_with(t, { marker });
  assert.equal(tagged(older).sha, sha(older, 'HEAD~1'));
});

test('without such a commit the last one is tagged, if its changelog has notes for the version', (t) => {
  const root = repo_with(t, { commits: ['feat: add export'] });
  assert.equal(tagged(root).sha, sha(root));
  assert.equal(sha(root, 'v1.2.3'), sha(root));
});

// The last commit is only as good as a release where nothing was released yet. After that it can
// be work that came later, and its tag would send that out under notes that don't mention it.
const RELEASED = {
  'by a commit': ['v1.2.2', 'feat: add export', 'v1.2.3 (#45)', 'fix: quote names'],
  'by a tag': [{ subject: 'feat: start over', tag: 'v1.2.2' }, 'feat: add export', 'Release 1.2.3', 'fix: quote names'],
};

for (const [how, commits] of Object.entries(RELEASED)) {
  test(`nothing_to_release: with an earlier release marked ${how}, a person has to say which commit it was`, (t) => {
    const { type, message } = refused(repo_with(t, { commits }), '--tag-only');
    assert.equal(type, 'nothing_to_release');
    assert.match(message, /no commit is called "v1\.2\.3".*`git tag -a v1\.2\.3 -m v1\.2\.3 <commit>`/);
  });
}

test('nothing_to_release: whoever makes the tag by hand hears that it has to be pushed, where tags are', (t) => {
  const message = (publish) => refused(repo_with(t, { commits: RELEASED['by a commit'], publish }), '--tag-only').message;
  assert.match(message({ pushTag: true }), /by hand too: `git push origin v1\.2\.3`/);
  assert.doesNotMatch(message({ pushBranch: true }), /git push/);
});

test('nothing_to_release: an earlier release on another branch counts too', (t) => {
  const root = repo_with(t, { commits: ['feat: add export'] });
  git(root, 'switch', '-q', '-c', 'maintenance');
  commit(root, 'fix: quote names', { tag: 'v1.2.2' });
  git(root, 'switch', '-q', 'main');
  assert.equal(refused(root, '--tag-only').type, 'nothing_to_release');
});

test('nothing_to_release: a version that was never released has nothing to tag', (t) => {
  for (const files of [{ 'CHANGELOG.md': '# Changelog\n\n## v1.2.30 — 2026-01-01\n\n- Export.\n' }, { 'CHANGELOG.md': '# Changelog\n' }]) {
    const { type, message } = refused(repo_with(t, { commits: ['v1.2.2', 'feat: add export'], files }), '--tag-only');
    assert.equal(type, 'nothing_to_release');
    assert.match(message, /1\.2\.3.*CHANGELOG\.md/);
  }
});

test('a release without notes gets its tag, and the answer says that CI will find none', (t) => {
  assert.equal(tagged(repo_with(t, { files: { 'CHANGELOG.md': '# Changelog\n' } })).section, null);
});

// ---------------------------------------------------------------- what stops it

// Each stops a release too, and leaves the repository as it was.
const STOPS = {
  dirty_tree: [{}, (root) => write(root, { 'notes.txt': 'later\n' })],
  wrong_branch: [{ preflight: { branch: 'main' } }, (root) => git(root, 'switch', '-q', '-c', 'next')],
  skew: [{
    skew: 'refuse', targets: [PACKAGE, { ...PACKAGE, path: 'plugin.json' }], files: { 'plugin.json': { name: 'example', version: '1.2.2' } },
  }],
  tag_exists: [{}, (root) => git(root, 'tag', 'v1.2.3')],
  config: [{ marker: { tag: false } }],
  prerelease_disabled: [{ version: '1.3.0-rc.1', commits: ['v1.3.0-rc.1'] }],
  behind_remote: [{ preflight: { upToDate: 'origin/main' } }, (root) => {
    add_remote(root);
    git(root, 'reset', '-q', '--hard', 'HEAD~1');
  }],
};

for (const [type, [config, set_up = () => {}]] of Object.entries(STOPS)) {
  test(`${type} stops it`, (t) => {
    const root = repo_with(t, config);
    set_up(root);
    assert.equal(refused(root, '--tag-only').type, type);
  });
}

test('a candidate can be tagged where the config allows them', (t) => {
  const root = repo_with(t, { version: '1.3.0-rc.1', commits: ['v1.3.0-rc.1'], semver: { prerelease: { enabled: true } } });
  assert.equal(tagged(root).tag, 'v1.3.0-rc.1');
});

// ---------------------------------------------------------------- the push

const BOTH = { publish: { pushBranch: true, pushTag: true } };

test('a release that is on the remote already only needs its tag there', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  const newest = sha(remote, 'main');
  const { sha: released, push } = tagged(root);
  assert.deepEqual([push.branch, push.tag], [true, true]);
  assert.deepEqual(release(root, 'push').out, { mode: 'pushed', branch: 'main', tag: 'v1.2.3' });
  assert.equal(sha(remote, 'main'), newest);
  assert.equal(sha(remote, 'v1.2.3'), released);
  assert.equal(fingerprint(root).state, null);
});

test('a release that is not goes out up to its commit, and work after it stays here', (t) => {
  const root = repo_with(t, { ...BOTH, commits: ['v1.2.2'] });
  const remote = add_remote(root);
  commit(root, 'v1.2.3');
  commit(root, 'feat: half of something');
  const { sha: released } = tagged(root);
  assert.equal(release(root, 'push').out.mode, 'pushed');
  assert.equal(sha(remote, 'main'), released);
  assert.equal(sha(remote, 'v1.2.3'), released);
});

test('tag_exists: a tag that only the remote has', (t) => {
  const root = repo_with(t, BOTH);
  const remote = add_remote(root);
  git(remote, 'tag', 'v1.2.3', 'main');
  assert.equal(refused(root, '--tag-only').type, 'tag_exists');
});
