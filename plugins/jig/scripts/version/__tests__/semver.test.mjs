// Tests for the version arithmetic: what a version is, which of two comes first, and what each
// release argument makes of the current one.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SEMVER_PATTERN, compare_versions, format_version, next_version, parse_version,
} from '../lib/semver.mjs';
import { refused, scratch_repo } from './helpers/repo.mjs';

// ---------------------------------------------------------------- parse

test('a version reads back as it was written, without its build metadata', () => {
  for (const text of ['0.0.0', '1.2.3', '10.20.30', '1.0.0-alpha', '1.0.0-rc.1', '1.0.0-0.3.7', '1.0.0-x-y-z.4', '1.0.0-0a']) {
    assert.equal(format_version(parse_version(text)), text);
  }
  assert.equal(format_version(parse_version('1.0.0-rc.1+build.5')), '1.0.0-rc.1');
});

test('a version is read whole where the text around it goes on', () => {
  const [found] = 'v = 1.0.0-0a.10+build; w = 2'.match(new RegExp(SEMVER_PATTERN));
  assert.equal(found, '1.0.0-0a.10+build');
});

test('what semver rules out is not a version', () => {
  for (const text of ['', '1', '1.2', '1.2.3.4', 'v1.2.3', '01.2.3', '1.2.3-', '1.2.3-rc..1', '1.2.3-01', '1.2.3-rc_1', '1.2.3+', ' 1.2.3', '1.2.3\n', 'dev']) {
    assert.equal(parse_version(text), null, JSON.stringify(text));
  }
});

// ---------------------------------------------------------------- rank

// The examples of semver 2.0 §11, each list in rising order.
const ORDERS = [
  ['1.0.0', '2.0.0', '2.1.0', '2.1.1'],
  ['1.0.0-alpha', '1.0.0'],
  ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0'],
  ['1.9.0', '1.10.0', '1.11.0'],
];

for (const order of ORDERS) {
  test(`in order: ${order.join(' < ')}`, () => {
    const versions = order.map(parse_version);
    versions.forEach((a, i) => versions.forEach((b, j) => {
      assert.equal(Math.sign(compare_versions(a, b)), Math.sign(i - j), `${order[i]} and ${order[j]}`);
    }));
  });
}

test('build metadata has no rank', () => {
  assert.equal(compare_versions(parse_version('1.0.0+a'), parse_version('1.0.0+b')), 0);
});

// ---------------------------------------------------------------- next

const PRE = { ids: ['alpha', 'beta', 'rc'], start: 1 };

// The argument table: what each request makes of a release and of a candidate. A string is
// the next version, a pattern the reason there is none.
const TABLE = [
  [{ bump: 'patch' }, '1.1.1', /`release`.*`pre`/],
  [{ bump: 'minor' }, '1.2.0', /`release`.*`pre`/],
  [{ bump: 'major' }, '2.0.0', /`release`.*`pre`/],
  [{ bump: 'minor', pre: 'rc' }, '1.2.0-rc.1', '1.3.0-rc.1'],
  [{ bump: 'patch', pre: 'beta' }, '1.1.1-beta.1', '1.2.1-beta.1'],
  [{ bump: 'major', pre: 'alpha' }, '2.0.0-alpha.1', '2.0.0-alpha.1'],
  [{ pre: null }, /isn't a prerelease/, '1.2.0-rc.3'],
  [{ pre: 'rc' }, /isn't a prerelease/, '1.2.0-rc.3'],
  [{ pre: 'beta' }, /isn't a prerelease/, /1\.2\.0-beta\.1 doesn't come after 1\.2\.0-rc\.2/],
  [{ release: true }, /isn't a prerelease/, '1.2.0'],
  [{ exact: '1.4.0' }, '1.4.0', '1.4.0'],
  [{ exact: '1.4.0-rc.1' }, '1.4.0-rc.1', '1.4.0-rc.1'],
];

for (const [request, from_release, from_candidate] of TABLE) {
  for (const [current, expected] of [['1.1.0', from_release], ['1.2.0-rc.2', from_candidate]]) {
    test(`${JSON.stringify(request)} from ${current}: ${expected}`, () => {
      const { version, error } = next_version(current, request, PRE);
      if (typeof expected === 'string') assert.equal(version, expected);
      else assert.match(error, expected);
    });
  }
}

test('an exact version has to be a version, and to come after the current one', () => {
  for (const exact of ['1.1.0', '1.0.9', '1.1.0-rc.1', '1.1.0+build.2']) {
    assert.match(next_version('1.1.0', { exact }, PRE).error, /doesn't come after 1\.1\.0/, exact);
  }
  assert.match(next_version('1.1.0', { exact: '1.4' }, PRE).error, /isn't a semantic version/);
});

test('a later name starts its own count, and a name the repository does not use is refused', () => {
  assert.equal(next_version('1.2.0-alpha.4', { pre: 'beta' }, PRE).version, '1.2.0-beta.1');
  assert.match(next_version('1.2.0-alpha.4', { pre: 'canary' }, PRE).error, /canary.*alpha\|beta\|rc/);
  assert.match(next_version('1.1.0', { bump: 'minor', pre: 'canary' }, PRE).error, /canary/);
});

test('the first candidate has the number the config says, and advice the name it says', () => {
  assert.equal(next_version('1.1.0', { bump: 'minor', pre: 'rc' }, { ...PRE, start: 0 }).version, '1.2.0-rc.0');
  assert.match(next_version('1.1.0', { pre: null }, { ...PRE, ids: ['next'] }).error, /`minor --pre next`/);
});

test('a candidate numbered some other way still moves on', () => {
  assert.equal(next_version('1.2.0-rc', { pre: null }, PRE).version, '1.2.0-rc.1');
  assert.equal(next_version('1.2.0-3', { pre: null }, PRE).version, '1.2.0-4');
  assert.equal(next_version('1.2.0-rc.9.hotfix', { pre: null }, PRE).version, '1.2.0-rc.10.hotfix');
});

test('a current version that is not semver says so', () => {
  assert.match(next_version('dev', { bump: 'patch' }, PRE).error, /dev/);
});

test('a release from such a version stops as a mistake in the config, not as a crash', (t) => {
  const { status, type, message } = refused(scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: 'dev' } },
    config: { targets: [{ type: 'json', path: 'package.json', key: 'version' }] },
  }), 'patch');
  assert.equal(status, 0);
  assert.equal(type, 'config');
  assert.match(message, /dev/);
});
