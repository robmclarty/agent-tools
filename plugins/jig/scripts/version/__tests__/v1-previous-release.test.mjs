// Pins v1: how the engine finds the release before this one, which is where the changelog's
// commit range starts. `since` is always a commit, or null when nothing was released yet.
// (v1-files.test.mjs says what these suites are for and what they leave out.)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bumped, commit, git, scratch_repo, sha } from './helpers/repo.mjs';

const TARGETS = [{ type: 'json', path: 'package.json', key: 'version' }];

function repo_with(t, marker, commits) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' } },
    config: { targets: TARGETS, ...(marker === null ? {} : { marker }) },
    commits,
  });
}

test('before the first release there is no previous one', (t) => {
  const root = repo_with(t, null, ['feat: add search', 'fix: repair search']);
  assert.equal(bumped(root, 'minor').since, null);
});

test('the newest release subject wins, whatever came after it', (t) => {
  const root = repo_with(t, null, ['v1.2.2', 'feat: add search', 'v1.2.3', 'fix: repair search', 'docs: explain search']);
  assert.equal(bumped(root, 'patch').since, sha(root, 'HEAD~2'));
});

const TEMPLATES = {
  'chore: release {version}': 'chore: release 1.2.3',
  'chore(release): v{version}': 'chore(release): v1.2.3',
  'chore(release): {version}': 'chore(release): 1.2.3',
};

for (const [template, subject] of Object.entries(TEMPLATES)) {
  test(`a "${template}" marker finds "${subject}" and writes the next one alike`, (t) => {
    const root = repo_with(t, { commit: template }, [subject, 'fix: repair search']);
    const release = bumped(root, 'patch');
    assert.equal(release.since, sha(root, 'HEAD~1'));
    assert.equal(release.subject, subject.replace('1.2.3', '1.2.4'));
  });
}

test('a subject has to be the marker and nothing more', (t) => {
  const root = repo_with(t, null, ['v1.2.3', 'Revert "v1.2.3"', 'v1.2.3 is out', 'docs: name v1.2.3', '1.2.3']);
  assert.equal(bumped(root, 'patch').since, sha(root, 'HEAD~4'));
});

test('a legacy subject still marks a release after a change of convention', (t) => {
  const marker = { commit: 'v{version}', legacy: ['chore: bump version to {version}', 'chore(release): bump Example to {version} and add changelog'] };
  const first = repo_with(t, marker, ['chore: bump version to 1.2.3', 'fix: repair search']);
  assert.equal(bumped(first, 'patch').since, sha(first, 'HEAD~1'));
  const worded = repo_with(t, marker, ['chore(release): bump Example to 1.2.3 and add changelog', 'fix: repair search']);
  assert.equal(bumped(worded, 'patch').since, sha(worded, 'HEAD~1'));
});

test('once the new convention has been used, the legacy one is older history', (t) => {
  const root = repo_with(t, { commit: 'v{version}', legacy: ['chore: bump version to {version}'] },
    ['chore: bump version to 1.2.2', 'feat: add search', 'v1.2.3', 'fix: repair search']);
  assert.equal(bumped(root, 'patch').since, sha(root, 'HEAD~1'));
});

test('an authoritative tag marks the release whatever the subject of its commit says', (t) => {
  const root = repo_with(t, { tag: true, tagAuthoritative: true }, [
    'v1.2.2',
    { subject: 'chore: bump Example to v1.2.3', tag: 'v1.2.3' },
    'fix: repair search',
  ]);
  const release = bumped(root, 'patch');
  assert.equal(release.since, sha(root, 'v1.2.3'));
  assert.notEqual(release.since, git(root, 'rev-parse', 'v1.2.3'), 'the commit, not the tag object');
});

test('with tags authoritative, a release tagged on another branch is not behind this one', (t) => {
  const root = repo_with(t, { tag: true, tagAuthoritative: true }, [{ subject: 'v1.2.3', tag: 'v1.2.3' }]);
  git(root, 'switch', '-q', '-c', 'next');
  commit(root, 'v2.0.0', { tag: 'v2.0.0' });
  git(root, 'switch', '-q', 'main');
  commit(root, 'fix: repair search');
  assert.equal(bumped(root, 'patch').since, sha(root, 'v1.2.3'));
});

test('with tags authoritative but none in reach, subjects decide', (t) => {
  const root = repo_with(t, { tag: true, tagAuthoritative: true }, ['v1.2.3', 'fix: repair search']);
  assert.equal(bumped(root, 'patch').since, sha(root, 'HEAD~1'));
});

test('without tags authoritative, the subject decides even where a tag sits elsewhere', (t) => {
  const root = repo_with(t, { tag: true }, [
    { subject: 'feat: add search', tag: 'v1.2.2' },
    'v1.2.3',
    'fix: repair search',
  ]);
  assert.equal(bumped(root, 'patch').since, sha(root, 'HEAD~1'));
});

test('a release made on a branch counts once it is merged', (t) => {
  const root = repo_with(t, { tag: true, tagAuthoritative: true }, ['feat: add search']);
  git(root, 'switch', '-q', '-c', 'release');
  commit(root, 'v1.2.3', { tag: 'v1.2.3' });
  git(root, 'switch', '-q', 'main');
  commit(root, 'docs: explain search');
  git(root, 'merge', '-q', '--no-ff', '-m', "Merge branch 'release'", 'release');
  commit(root, 'fix: repair search');
  assert.equal(bumped(root, 'patch').since, sha(root, 'v1.2.3'));
});
