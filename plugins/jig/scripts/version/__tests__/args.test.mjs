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
  '1.4.0': { exact: '1.4.0' },
  'v1.4.0-rc.1': { exact: '1.4.0-rc.1' },
  '--repair-skew': 'repair-skew',
  '--tag-only': 'tag-only',
  init: 'init',
  doctor: 'doctor',
};

for (const [line, expected] of Object.entries(FORMS)) {
  test(`\`${line}\` asks for ${JSON.stringify(expected)}`, () => {
    const { request, mode } = parse_args(line.split(' '));
    assert.deepEqual(request ?? mode, expected);
  });
}

test('--allow-breaking goes with any release', () => {
  assert.equal(parse_args(['minor']).allow_breaking, false);
  for (const line of ['minor --allow-breaking', '--allow-breaking minor', 'minor --pre rc --allow-breaking', 'release --allow-breaking', '1.4.0 --allow-breaking']) {
    const { request, allow_breaking } = parse_args(line.split(' '));
    assert.ok(request, line);
    assert.equal(allow_breaking, true, line);
  }
});

test('--dry-run goes with any release too, and with --allow-breaking', () => {
  assert.equal(parse_args(['minor']).dry_run, false);
  for (const line of ['minor --dry-run', '--dry-run pre rc', '1.4.0 --dry-run', 'release --allow-breaking --dry-run']) {
    const { request, dry_run } = parse_args(line.split(' '));
    assert.ok(request, line);
    assert.equal(dry_run, true, line);
  }
});

const NONSENSE = [
  'minor --pre', 'minor rc', 'minor --pre rc 2', 'pre beta 2', 'release minor', '--pre rc', 'patch --repair-skew',
  '1.4.0 --pre rc', 'minor 1.4.0', 'init minor', 'init --allow-breaking', '--allow-breaking', 'Minor', 'version 1.4.0',
  '--dry-run', 'init --dry-run', '--repair-skew --dry-run', '--tag-only --dry-run', 'minor --tag-only',
  'doctor --dry-run',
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

// ---------------------------------------------------------------- an exact version

test('an exact version is a release like any other, with or without the v of its tag', (t) => {
  for (const line of ['1.4.0', 'v1.4.0']) {
    const root = repo_at(t, '1.2.3');
    const { old, new: version, tag, heading } = bumped(root, line);
    assert.deepEqual({ old, version, tag, heading }, {
      old: '1.2.3', version: '1.4.0', tag: 'v1.4.0', heading: '## v1.4.0 — {date}',
    });
    assert.equal(JSON.parse(read(root, 'package.json')).version, '1.4.0');
  }
});

test('an exact version has to be one, and to come after the current one', (t) => {
  const root = repo_at(t, '1.2.3');
  const says = { '1.4': /1\.4 isn't a semantic version/, '1.2.3': /1\.2\.3 doesn't come after 1\.2\.3/, '1.2.2': /1\.2\.2 doesn't come after/ };
  for (const [version, expected] of Object.entries(says)) {
    const { type, message } = refused(root, version);
    assert.equal(type, 'usage', version);
    assert.match(message, expected);
  }
});

// ---------------------------------------------------------------- release candidates

for (const args of [['minor', '--pre', 'rc'], ['pre'], ['pre', 'beta'], ['release'], ['1.4.0-rc.1']]) {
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
