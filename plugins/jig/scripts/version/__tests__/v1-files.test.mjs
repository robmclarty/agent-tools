// Pins v1: what a bump does to the files that hold a version.
//
// The v1-*.test.mjs suites were written against the unchanged v1 engine, before v2 touched
// anything, and hold what a repository already configured for /version can count on. They
// stay as written while the engine changes under them.
//
// Left out on purpose, because v2 sets out to change it:
//   - a bump with nothing to release, or whose tag already exists, goes ahead
//   - a release candidate's tag passes for the previous release
//   - a release line in a commit's body counts as a release
//   - with tags not authoritative, a tag is never looked at
//   - a version file that doesn't parse exits 2, which hides the message from the skill
//   - a config without `marker.tag` doesn't tag
//   - `--repair-skew` ignores a bump type given beside it
//   - of two bump types, the last one counts
//   - a driver that is missing or fails stops a bump when the first version file already holds
//     the new version, and the file is left that way
//   - a json file is written anew, so an object or a list on one line ends up on several

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bumped, changed_files, engine, json, read, scratch_repo, write } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

function manifest(version, name = 'example') {
  return { name, version, private: true };
}

const BUMPS = [
  ['patch', '1.2.3', '1.2.4'],
  ['minor', '1.2.3', '1.3.0'],
  ['major', '1.2.3', '2.0.0'],
  ['patch', '0.0.0', '0.0.1'],
  ['minor', '0.9.12', '0.10.0'],
];

for (const [type, old, next] of BUMPS) {
  test(`${type} takes ${old} to ${next}`, (t) => {
    const root = scratch_repo(t, {
      files: { 'package.json': manifest(old) },
      config: { targets: [PACKAGE] },
      commits: [`v${old}`, 'fix: repair search'],
    });
    const release = bumped(root, type);
    assert.equal(release.old, old);
    assert.equal(release.new, next);
    assert.deepEqual(release.files, [{ rel: 'package.json', old, changed: true, skewed: false }]);
    assert.equal(read(root, 'package.json'), json(manifest(next)));
  });
}

test('a bump started from a folder inside the repository finds its root', (t) => {
  const root = scratch_repo(t, {
    files: { 'package.json': manifest('1.2.3'), 'src/index.js': '' },
    config: { targets: [PACKAGE] },
  });
  assert.equal(engine(`${root}/src`, 'patch').out.new, '1.2.4');
  assert.equal(read(root, 'package.json'), json(manifest('1.2.4')));
});

const LAYOUTS = {
  'two spaces and a final newline': (version) => `${JSON.stringify(manifest(version), null, 2)}\n`,
  'four spaces and no final newline': (version) => JSON.stringify(manifest(version), null, 4),
  'tabs and a final newline': (version) => `${JSON.stringify(manifest(version), null, '\t')}\n`,
};

for (const [name, layout] of Object.entries(LAYOUTS)) {
  test(`a json file keeps its layout: ${name}`, (t) => {
    const root = scratch_repo(t, {
      files: { 'package.json': layout('1.2.3') },
      config: { targets: [PACKAGE] },
    });
    bumped(root, 'minor');
    assert.equal(read(root, 'package.json'), layout('1.3.0'));
  });
}

test('a dotted key reaches one nested version and leaves its neighbours alone', (t) => {
  const catalog = (version) => json({
    version: '9.9.9',
    metadata: { description: 'A catalog.', version },
    plugins: [{ name: 'one', version: '1.2.3' }],
  });
  const root = scratch_repo(t, {
    files: { 'catalog.json': catalog('1.2.3') },
    config: { targets: [{ type: 'json', path: 'catalog.json', key: 'metadata.version' }] },
  });
  bumped(root, 'patch');
  assert.equal(read(root, 'catalog.json'), catalog('1.2.4'));
});

test('a regex target changes the one version its literal names', (t) => {
  const source = (version) => `package main\n\nMIN_VERSION :: "1.2.3"\nVERSION :: "${version}" // was "1.2.3"\n`;
  const root = scratch_repo(t, {
    files: { 'src/main.odin': source('1.2.3') },
    config: { targets: [{ type: 'regex', path: 'src/main.odin', match: '\nVERSION :: "{semver}"' }] },
  });
  bumped(root, 'minor');
  assert.equal(read(root, 'src/main.odin'), source('1.3.0'));
});

test("a literal over two lines finds a package's own version among its dependencies'", (t) => {
  const project = (version) => `[project]\nname = "example"\nversion = "${version}"\ndependencies = ["other==1.2.3"]\n`;
  const lock = (version) => [
    'version = 1',
    '[[package]]\nname = "other"\nversion = "1.2.3"',
    `[[package]]\nname = "example"\nversion = "${version}"\nsource = { virtual = "." }`,
    '[[package]]\nname = "zeta"\nversion = "1.2.3"\n',
  ].join('\n\n');
  const match = 'name = "example"\nversion = "{semver}"';
  const root = scratch_repo(t, {
    files: { 'pyproject.toml': project('1.2.3'), 'uv.lock': lock('1.2.3') },
    config: {
      targets: [
        { type: 'regex', path: 'pyproject.toml', match },
        { type: 'regex', path: 'uv.lock', match },
      ],
    },
  });
  const release = bumped(root, 'minor');
  assert.deepEqual(release.files.map(({ rel }) => rel), ['pyproject.toml', 'uv.lock']);
  assert.equal(read(root, 'pyproject.toml'), project('1.3.0'));
  assert.equal(read(root, 'uv.lock'), lock('1.3.0'));
});

const PLISTS = {
  'on one line': '<key>CFBundleShortVersionString</key><string>{semver}</string>',
  'on two lines': '<key>CFBundleShortVersionString</key>\n\t<string>{semver}</string>',
};

for (const [name, match] of Object.entries(PLISTS)) {
  test(`an Info.plist with key and value ${name} changes its version and not its build number`, (t) => {
    const plist = (version) => `<plist version="1.0">\n<dict>\n\t${match.replace('{semver}', version)}\n\t<key>CFBundleVersion</key><string>7</string>\n\t<key>LSMinimumSystemVersion</key><string>14.0.0</string>\n</dict>\n</plist>\n`;
    const root = scratch_repo(t, {
      files: { 'Info.plist': plist('1.2.3') },
      config: { targets: [{ type: 'regex', path: 'Info.plist', match }] },
    });
    bumped(root, 'minor');
    assert.equal(read(root, 'Info.plist'), plist('1.3.0'));
  });
}

test('a file that fell behind is brought level and reported', (t) => {
  const root = scratch_repo(t, {
    files: {
      'package.json': manifest('1.2.3'),
      'behind.json': manifest('1.1.0'),
      'ahead.json': manifest('1.2.4'),
    },
    config: {
      targets: [PACKAGE, { ...PACKAGE, path: 'behind.json' }, { ...PACKAGE, path: 'ahead.json' }],
    },
  });
  const release = bumped(root, 'patch');
  assert.deepEqual(release.files, [
    { rel: 'package.json', old: '1.2.3', changed: true, skewed: false },
    { rel: 'behind.json', old: '1.1.0', changed: true, skewed: true },
    { rel: 'ahead.json', old: '1.2.4', changed: false, skewed: true },
  ]);
  for (const rel of ['package.json', 'behind.json', 'ahead.json']) {
    assert.equal(read(root, rel), json(manifest('1.2.4')), rel);
  }
});

test('discover adds each file its globs find, in order and once', (t) => {
  const constant = (version) => `export const version = '${version}';\n`;
  const root = scratch_repo(t, {
    files: {
      'package.json': manifest('1.2.3'),
      'packages/b/package.json': manifest('1.2.3', 'b'),
      'packages/a/package.json': manifest('1.2.3', 'a'),
      'packages/a/src/version.ts': constant('1.2.3'),
      'packages/a/fixtures/package.json': manifest('1.2.3', 'too deep'),
      'packages/README.md': 'Not a package.\n',
    },
    config: {
      targets: [PACKAGE, { ...PACKAGE, path: 'packages/b/package.json' }],
      discover: [
        { glob: 'packages/*/package.json', type: 'json', key: 'version' },
        { glob: 'packages/*/src/version.ts', type: 'regex', match: "export const version = '{semver}';" },
        { glob: 'apps/*/package.json', type: 'json', key: 'version' },
      ],
    },
  });
  const release = bumped(root, 'minor');
  const files = ['package.json', 'packages/b/package.json', 'packages/a/package.json', 'packages/a/src/version.ts'];
  assert.deepEqual(release.files.map(({ rel }) => rel), files);
  assert.deepEqual(changed_files(root), [...files].sort());
  assert.equal(read(root, 'packages/a/package.json'), json(manifest('1.3.0', 'a')));
  assert.equal(read(root, 'packages/a/src/version.ts'), constant('1.3.0'));
});

test('a driver is given the new version, does the writing and names what it wrote', (t) => {
  const root = scratch_repo(t, {
    files: {
      'package.json': manifest('1.2.3'),
      VERSION: '1.2.3\n',
      'scripts/driver.sh': '#!/bin/sh\necho "$1" > VERSION\necho VERSION\n',
    },
    config: { targets: [PACKAGE], driver: './scripts/driver.sh' },
  });
  const release = bumped(root, 'minor');
  assert.deepEqual(release.files.map(({ rel, changed }) => [rel, changed]), [['package.json', true], ['VERSION', true]]);
  assert.equal(read(root, 'VERSION'), '1.3.0\n');
  assert.deepEqual(changed_files(root), ['VERSION', 'package.json']);
});

test("a file git ignores doesn't stand in a bump's way, and nothing else is touched", (t) => {
  const root = scratch_repo(t, {
    files: { 'package.json': manifest('1.2.3'), '.gitignore': 'dist/\n', 'README.md': 'Version 1.2.3.\n' },
    config: { targets: [PACKAGE] },
  });
  write(root, { 'dist/out.js': '' });
  bumped(root, 'patch');
  assert.deepEqual(changed_files(root), ['package.json']);
});
