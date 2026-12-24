// Pins v1: when the engine stops. Each run here gives a reason under one of v1's four types
// (usage, dirty_tree, config, runtime), and all but the last two are held to leaving the
// repository exactly as it was. Those two are about a driver, which v1 looks for only after
// it has written the first version file.
// (v1-files.test.mjs says what these suites are for and what they leave out.)

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { engine, git, refused, scratch_dir, scratch_repo, write } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };
const READY = { files: { 'package.json': { name: 'example', version: '1.2.3' } }, config: { targets: [PACKAGE] } };

// ---------------------------------------------------------------- usage

const USAGE = {
  'nothing at all': [[], /patch/],
  'a word it does not know': [['bugfix'], /bugfix/],
  'a flag it does not know': [['patch', '--force'], /--force/],
  'init and a bump': [['init', 'patch'], /init/],
  'init and a repair': [['init', '--repair-skew'], /init/],
};

for (const [name, [args, reason]] of Object.entries(USAGE)) {
  test(`usage: ${name}`, (t) => {
    const { status, type, message } = refused(scratch_repo(t, READY), ...args);
    assert.equal(type, 'usage');
    assert.equal(status, 0);
    assert.match(message, reason);
  });
}

// ---------------------------------------------------------------- dirty_tree

const DIRT = {
  'a changed file': (root) => write(root, { 'README.md': 'Changed.\n' }),
  'a staged change': (root) => {
    write(root, { 'README.md': 'Changed.\n' });
    git(root, 'add', 'README.md');
  },
  'a new file': (root) => write(root, { 'draft.md': 'Work in progress.\n' }),
};

for (const [name, change] of Object.entries(DIRT)) {
  test(`dirty_tree: ${name} stops a bump and is named`, (t) => {
    const root = scratch_repo(t, { ...READY, files: { ...READY.files, 'README.md': 'Example.\n' } });
    change(root);
    const { status, type, message } = refused(root, 'minor');
    assert.equal(type, 'dirty_tree');
    assert.equal(status, 0);
    assert.match(message, name === 'a new file' ? /draft\.md/ : /README\.md/);
  });
}

test('dirty_tree comes before anything the config has wrong', (t) => {
  const root = scratch_repo(t, { files: READY.files });
  write(root, { 'draft.md': 'Work in progress.\n' });
  assert.equal(refused(root, 'patch').type, 'dirty_tree');
});

// ---------------------------------------------------------------- config

const CONFIGS = {
  'none at all': [undefined, /\.claude\/version\.json/],
  'not JSON': ['{ "targets": [', /JSON/],
  'no targets': [{}, /targets/],
  'an empty list of targets': [{ targets: [] }, /targets/],
  'a type it does not know': [{ targets: [{ ...PACKAGE, type: 'toml' }] }, /toml/],
  'a json target without a key': [{ targets: [{ type: 'json', path: 'package.json' }] }, /key/],
  'a regex target without a place for the version': [{ targets: [{ type: 'regex', path: 'package.json', match: 'version' }] }, /\{semver\}/],
  'a regex target with two places': [{ targets: [{ type: 'regex', path: 'package.json', match: '{semver} {semver}' }] }, /\{semver\}/],
  'a target without a path': [{ targets: [{ type: 'json', key: 'version' }] }, /path/],
  'a target that is not there': [{ targets: [PACKAGE, { ...PACKAGE, path: 'gone.json' }] }, /gone\.json/],
  'a discover rule without a glob': [{ targets: [PACKAGE], discover: [{ type: 'json', key: 'version' }] }, /glob/],
  'a marker without a place for the version': [{ targets: [PACKAGE], marker: { commit: 'release' } }, /marker\.commit/],
  'a changelog style it does not know': [{ targets: [PACKAGE], changelog: { style: 'fancy' } }, /fancy/],
};

for (const [name, [config, reason]] of Object.entries(CONFIGS)) {
  test(`config: ${name}`, (t) => {
    const { status, type, message } = refused(scratch_repo(t, { ...READY, config }), 'patch');
    assert.equal(type, 'config');
    assert.equal(status, 0);
    assert.match(message, reason);
  });
}

// ---------------------------------------------------------------- runtime

test('runtime: outside a repository there is nothing to release', (t) => {
  const dir = scratch_dir(t);
  write(dir, READY.files);
  const { status, type, message } = refused(dir, 'patch');
  assert.equal(type, 'runtime');
  assert.equal(status, 0);
  assert.match(message, /git repository/);
});

const UNREADABLE = {
  'a file without the line its target names': [
    { 'version.ts': "export const release = '1.2.3';\n" },
    { type: 'regex', path: 'version.ts', match: "export const version = '{semver}';" },
    /version\.ts/,
  ],
  'a json file without a version at its key': [{ 'plugin.json': { name: 'plugin' } }, { ...PACKAGE, path: 'plugin.json' }, /plugin\.json/],
};

for (const [name, [files, target, reason]] of Object.entries(UNREADABLE)) {
  test(`${name} stops the bump before the first file is written`, (t) => {
    const root = scratch_repo(t, { files: { ...READY.files, ...files }, config: { targets: [PACKAGE, target] } });
    assert.match(refused(root, 'patch').message, reason);
  });
}

test('a discovered file has to hold its version too', (t) => {
  const root = scratch_repo(t, {
    files: { ...READY.files, 'packages/a/src/version.ts': 'export {};\n' },
    config: { targets: [PACKAGE], discover: [{ glob: 'packages/*/src/version.ts', type: 'regex', match: "export const version = '{semver}';" }] },
  });
  assert.match(refused(root, 'patch').message, /packages\/a\/src\/version\.ts/);
});

test('a first version that is not semver stops the bump', (t) => {
  const root = scratch_repo(t, { ...READY, files: { 'package.json': { name: 'example', version: 'dev' } } });
  assert.match(refused(root, 'patch').message, /dev/);
});

// By now package.json holds the new version, so these look at the answer and not at the files.

test('runtime: a driver that fails is reported with what it said', (t) => {
  const root = scratch_repo(t, {
    files: { ...READY.files, 'driver.sh': '#!/bin/sh\necho "no version file" >&2\nexit 3\n' },
    config: { targets: [PACKAGE], driver: './driver.sh' },
  });
  const { status, out } = engine(root, 'patch');
  assert.equal(status, 0);
  assert.equal(out.mode, 'error');
  assert.equal(out.error_type, 'runtime');
  assert.match(out.message, /driver\.sh/);
  assert.match(out.message, /no version file/);
});

test('config: a driver that is not there', (t) => {
  const root = scratch_repo(t, { ...READY, config: { targets: [PACKAGE], driver: join('scripts', 'gone.sh') } });
  const { out } = engine(root, 'patch');
  assert.equal(out.error_type, 'config');
  assert.match(out.message, /gone\.sh/);
});
