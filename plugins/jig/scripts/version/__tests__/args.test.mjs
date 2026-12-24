// Tests for the release arguments: what each form asks for, what makes no sense, and that
// release candidates wait for the config to allow them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse_args } from '../lib/args.mjs';
import { bumped, engine, read, refused, scratch_repo } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

function repo_at(t, version, prerelease) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version } },
    config: { targets: [PACKAGE], ...(prerelease ? { semver: { prerelease } } : {}) },
  });
}

// ---------------------------------------------------------------- forms

const FORMS = {
  patch: { bump: 'patch' },
  'minor --pre rc': { bump: 'minor', pre: 'rc' },
  pre: { pre: null },
  'pre beta': { pre: 'beta' },
  release: { release: true },
  '--repair-skew': 'repair-skew',
  init: 'init',
};

for (const [line, expected] of Object.entries(FORMS)) {
  test(`\`${line}\` asks for ${JSON.stringify(expected)}`, () => {
    const { request, mode } = parse_args(line.split(' '));
    assert.deepEqual(request ?? mode, expected);
  });
}

test('--allow-breaking goes with any release', () => {
  assert.equal(parse_args(['minor']).allow_breaking, false);
  for (const line of ['minor --allow-breaking', '--allow-breaking minor', 'minor --pre rc --allow-breaking', 'release --allow-breaking']) {
    const { request, allow_breaking } = parse_args(line.split(' '));
    assert.ok(request, line);
    assert.equal(allow_breaking, true, line);
  }
});

const NONSENSE = [
  'minor --pre', 'minor rc', 'minor --pre rc 2', 'pre beta 2', 'release minor', '--pre rc', 'patch --repair-skew',
  'init minor', 'init --allow-breaking', '--allow-breaking', 'Minor',
];

for (const line of NONSENSE) {
  test(`\`${line}\` makes no sense`, () => {
    const { error, ...rest } = parse_args(line.split(' '));
    assert.equal(typeof error, 'string');
    assert.deepEqual(rest, {});
  });
}

// ---------------------------------------------------------------- usage

test('a bare /version is answered with the versions it could make', (t) => {
  const { status, out } = engine(repo_at(t, '1.2.3'));
  assert.equal(status, 0);
  assert.equal(out.mode, 'usage');
  assert.deepEqual(out.candidates, { patch: '1.2.4', minor: '1.3.0', major: '2.0.0' });
});

test('on a candidate the ways on are the next one and the release', (t) => {
  const root = repo_at(t, '1.2.0-rc.2', { enabled: true });
  assert.deepEqual(engine(root).out.candidates, { pre: '1.2.0-rc.3', release: '1.2.0' });
  const { type, message } = refused(root, 'minor');
  assert.equal(type, 'usage');
  assert.match(message, /`release`/);
});

test('a repository without a config still gets the message', (t) => {
  const { out } = engine(scratch_repo(t, { files: { 'package.json': { name: 'example', version: '1.2.3' } } }), 'bugfix');
  assert.equal(out.mode, 'usage');
  assert.match(out.message, /bugfix/);
  assert.deepEqual(out.candidates, {});
});

// ---------------------------------------------------------------- release candidates

for (const args of [['minor', '--pre', 'rc'], ['pre'], ['pre', 'beta'], ['release']]) {
  test(`prerelease_disabled: \`${args.join(' ')}\` waits for the config to allow it`, (t) => {
    const { status, type, message } = refused(repo_at(t, '1.2.3'), ...args);
    assert.equal(type, 'prerelease_disabled');
    assert.equal(status, 0);
    assert.match(message, /semver\.prerelease\.enabled/);
  });
}

test('a candidate is written like any version, under the names and from the number the config gives', (t) => {
  const root = repo_at(t, '1.2.3', { enabled: true, ids: ['next'], start: 0 });
  assert.equal(bumped(root, 'minor', '--pre', 'next').new, '1.3.0-next.0');
  assert.equal(JSON.parse(read(root, 'package.json')).version, '1.3.0-next.0');
  const { type, message } = refused(repo_at(t, '1.2.3', { enabled: true, ids: ['next'] }), 'minor', '--pre', 'rc');
  assert.equal(type, 'usage');
  assert.match(message, /rc.*next/);
});
