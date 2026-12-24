// Tests for the previous release: which commit the next release's changes start after, told
// from tags or from subjects, with release candidates in between.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { version_in } from '../lib/markers.mjs';
import { format_version } from '../lib/semver.mjs';
import { commit, engine, git, scratch_repo, sha, start_over } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

function repo_at(t, version, { marker, commits }) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version } },
    config: { targets: [PACKAGE], marker, semver: { prerelease: { enabled: true } } },
    commits,
  });
}

// What `plan` says the changes start after.
function since(root, ...args) {
  const { out } = engine(root, ...args);
  assert.ok(Object.hasOwn(out, 'since'), out.message);
  return { since: out.since, since_kind: out.since_kind };
}

// ---------------------------------------------------------------- candidates in between

const plain = () => 'chore: ship it';
const WAYS = {
  'tags that lead': { kind: 'tag', marker: { tagAuthoritative: true }, subject: plain, tag: (v) => `v${v}` },
  'tags of another name': { kind: 'tag', marker: { tagAuthoritative: true, tagName: 'example@{version}' }, subject: plain, tag: (v) => `example@${v}` },
  'tags where no subject says it': { kind: 'tag', marker: {}, subject: plain, tag: (v) => `v${v}` },
  subjects: { kind: 'commit', marker: {}, subject: (v) => `v${v}` },
  'conventional subjects': { kind: 'commit', marker: { commit: 'chore(release): {version}', tag: false }, subject: (v) => `chore(release): ${v}` },
  'subjects of an older convention': { kind: 'commit', marker: { legacy: ['chore: bump to {version} (release)'] }, subject: (v) => `chore: bump to ${v} (release)` },
  'subjects where no tag says it': { kind: 'commit', marker: { tagAuthoritative: true }, subject: (v) => `v${v}` },
};

for (const [name, { kind, marker, subject, tag }] of Object.entries(WAYS)) {
  test(`a candidate starts at the last candidate and a final release at the last final one: ${name}`, (t) => {
    const released = (version) => ({ subject: subject(version), tag: tag?.(version) });
    const root = repo_at(t, '1.2.0-rc.2', {
      marker,
      commits: [
        released('1.1.0'), 'feat: add export',
        released('1.2.0-rc.1'), 'fix: quote names',
        released('1.2.0-rc.2'), 'fix: order rows',
      ],
    });
    const [, final, , , , candidate] = git(root, 'log', '--reverse', '--format=%H').split('\n');
    assert.deepEqual(since(root, 'pre'), { since: candidate, since_kind: kind });
    start_over(root);
    assert.deepEqual(since(root, 'release'), { since: final, since_kind: kind });
  });
}

// ---------------------------------------------------------------- ranking

test('the newest release is the highest version, not the last one made', (t) => {
  const root = repo_at(t, '1.10.0', {
    marker: { tagAuthoritative: true },
    commits: [{ subject: 'chore: ship it', tag: 'v1.10.0' }, { subject: 'chore: ship it again', tag: 'v1.9.1' }, 'fix: order rows'],
  });
  assert.equal(since(root, 'patch').since, sha(root, 'v1.10.0'));
});

test('a release later than the next one is not the previous one', (t) => {
  const root = repo_at(t, '1.2.3', { commits: ['v1.2.3', 'feat: try a new parser', 'v2.0.0', 'revert: the new parser'] });
  assert.equal(since(root, 'patch').since, sha(root, 'HEAD~3'));
});

test('a tag on another branch is not a release of this one', (t) => {
  const root = repo_at(t, '1.2.3', {
    marker: { tagAuthoritative: true },
    commits: [{ subject: 'chore: ship it', tag: 'v1.2.2' }, 'fix: repair search'],
  });
  git(root, 'switch', '-q', '-c', 'other');
  commit(root, 'chore: ship it', { tag: 'v1.2.3' });
  git(root, 'switch', '-q', 'main');
  assert.equal(since(root, 'patch').since, sha(root, 'v1.2.2'));
});

test('a release named in a commit body is not a release', (t) => {
  const root = repo_at(t, '1.2.3', { commits: ['v1.2.2', { subject: 'docs: explain tags', body: 'v1.2.3' }, 'fix: repair search'] });
  assert.equal(since(root, 'patch').since, sha(root, 'HEAD~2'));
});

// ---------------------------------------------------------------- reading a template

const READINGS = [
  ['v1.2.3', 'v{version}', '1.2.3'],
  ['v1.2.3-rc.1', 'v{version}', '1.2.3-rc.1'],
  ['1.2.3', '{version}', '1.2.3'],
  ['release 1.2.3 (#4)', 'release {version} (#4)', '1.2.3'],
  ['v1.2.3 notes', 'v{version}', null],
  ['Revert "v1.2.3"', 'v{version}', null],
  ['v1.2', 'v{version}', null],
  ['v', 'v{version}', null],
  ['vv', 'v{version}v', null],
];

for (const [text, template, expected] of READINGS) {
  test(`${JSON.stringify(text)} read through ${JSON.stringify(template)} is ${expected}`, () => {
    const version = version_in(text, template);
    assert.equal(version && format_version(version), expected);
  });
}
