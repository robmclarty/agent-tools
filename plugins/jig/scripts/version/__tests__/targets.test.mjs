// Tests for the files that hold a version: how it's found, and that a bump changes it and
// nothing around it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { with_version } from '../lib/targets.mjs';
import { bumped, git, read, refused, scratch_repo } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

// ---------------------------------------------------------------- json

// npm keeps the package's own version twice, the second time under an empty key.
const LOCKFILE = {
  name: 'example',
  version: '1.2.0',
  lockfileVersion: 3,
  requires: true,
  packages: {
    '': { name: 'example', version: '1.2.0', dependencies: { 'other.js': '^2.0.0' } },
    'node_modules/other.js': { version: '2.0.0', resolved: 'https://registry.npmjs.org/other.js/-/other.js-2.0.0.tgz' },
  },
};

test("a key given as segments reaches a lockfile's own version", (t) => {
  const segments = ['packages', '', 'version'];
  const root = scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' }, 'package-lock.json': LOCKFILE },
    config: { targets: [PACKAGE, { ...PACKAGE, path: 'package-lock.json' }, { type: 'json', path: 'package-lock.json', key: segments }] },
  });
  assert.deepEqual(bumped(root, 'patch').files, [
    { rel: 'package.json', old: '1.2.3', changed: true, skewed: false },
    { rel: 'package-lock.json', old: '1.2.0', changed: true, skewed: true },
    { rel: 'package-lock.json', old: '1.2.0', changed: true, skewed: true },
  ]);
  const expected = structuredClone(LOCKFILE);
  expected.version = '1.2.4';
  expected.packages[''].version = '1.2.4';
  assert.deepEqual(JSON.parse(read(root, 'package-lock.json')), expected);
});

test('only the version changes in a json file, whatever its layout', (t) => {
  const by_hand = '{\n\t"name": "example",   "version" : "1.2.3",\n\t"engines": { "node": ">=18" },\n\t"files": ["dist", "caf\\u00e9"]\n}';
  const root = scratch_repo(t, { files: { 'package.json': by_hand }, config: { targets: [PACKAGE] } });
  bumped(root, 'patch');
  assert.equal(read(root, 'package.json'), by_hand.replace('1.2.3', '1.2.4'));
  assert.equal(git(root, 'diff', '--numstat', 'HEAD'), '1\t1\tpackage.json');
});

const LAYOUTS = {
  'the key also sits deeper, earlier in the file': ['{"a":{"version":"9"},"version":"1.2.3"}', 'version', '{"a":{"version":"9"},"version":"1.2.4"}'],
  'the key also sits in a list': ['{"a":[{"version":"9"},"version"],"version":"1.2.3"}', 'version', '{"a":[{"version":"9"},"version"],"version":"1.2.4"}'],
  'a value reads like the key': ['{"a":"version","b":":","version":"1.2.3"}', 'version', '{"a":"version","b":":","version":"1.2.4"}'],
  'a string holds quotes and braces': ['{"a":"\\"}{","version":"1.2.3"}', 'version', '{"a":"\\"}{","version":"1.2.4"}'],
  'a dot-path goes into an object': ['{"version":"9","metadata":{"version":"1.2.3"}}', 'metadata.version', '{"version":"9","metadata":{"version":"1.2.4"}}'],
  'a segment is a place in a list': ['{"plugins":[{"version":"9"},{"version":"1.2.3"}]}', ['plugins', '1', 'version'], '{"plugins":[{"version":"9"},{"version":"1.2.4"}]}'],
  'the key is given twice, where the last counts': ['{"version":"9","version":"1.2.3"}', 'version', '{"version":"9","version":"1.2.4"}'],
};

for (const [name, [before, key, after]] of Object.entries(LAYOUTS)) {
  test(`a version is replaced in place when ${name}`, () => {
    assert.equal(with_version({ type: 'json', key }, before, '1.2.4'), after);
  });
}

// ---------------------------------------------------------------- unreadable

const UNREADABLE = {
  'it is not JSON': ['{ "version": ', 'version', /plugin\.json is not valid JSON/],
  'its key is not there': [{ name: 'plugin' }, 'version', /plugin\.json .*`version`/],
  'its key holds a number': [{ version: 1 }, 'version', /plugin\.json .*`version`/],
  'its segments lead nowhere': [{ packages: {} }, ['packages', '', 'version'], /plugin\.json .*`packages\.\.version`/],
};

for (const [name, [content, key, reason]] of Object.entries(UNREADABLE)) {
  test(`config: a version file stops the bump when ${name}`, (t) => {
    const root = scratch_repo(t, {
      files: { 'package.json': { name: 'example', version: '1.2.3' }, 'plugin.json': content },
      config: { targets: [PACKAGE, { type: 'json', path: 'plugin.json', key }] },
    });
    const { status, type, message } = refused(root, 'patch');
    assert.equal(type, 'config');
    assert.equal(status, 0);
    assert.match(message, reason);
  });
}

// ---------------------------------------------------------------- lines

test('a line can hold a candidate, and the text around the version stays', (t) => {
  const root = scratch_repo(t, {
    files: { VERSION: '1.2.3', 'image.txt': 'example:1.2.3-slim and other:1.2.3-slim\n' },
    config: {
      targets: [
        { type: 'regex', path: 'VERSION', match: '{semver}' },
        { type: 'regex', path: 'image.txt', match: 'example:{semver}-slim' },
      ],
    },
  });
  bumped(root, 'patch');
  assert.equal(read(root, 'VERSION'), '1.2.4');
  assert.equal(read(root, 'image.txt'), 'example:1.2.4-slim and other:1.2.3-slim\n');
  assert.equal(with_version({ type: 'regex', match: 'v = {semver};' }, 'v = 1.2.0-rc.9;', '1.2.0-rc.10'), 'v = 1.2.0-rc.10;');
});
