// Pins v1: the two modes beside a bump. `--repair-skew` brings every version file level with
// the first and commits nothing. `init` changes nothing at all: it reports what it finds, and
// the skill drafts a config from that.
// (v1-files.test.mjs says what these suites are for and what they leave out.)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add_remote, engine, fingerprint, git, json, read, scratch_repo, sha, write } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };
const manifest = (version, name = 'example') => ({ name, version });

// ---------------------------------------------------------------- repair-skew

function skewed_repo(t, config = {}) {
  return scratch_repo(t, {
    files: { 'package.json': manifest('1.2.3'), 'plugin.json': manifest('1.1.0', 'plugin') },
    config: { targets: [PACKAGE, { ...PACKAGE, path: 'plugin.json' }], ...config },
  });
}

test('repair brings the other files level with the first and leaves the change uncommitted', (t) => {
  const root = skewed_repo(t);
  const head = sha(root);
  const { status, out } = engine(root, '--repair-skew');
  assert.equal(status, 0);
  assert.equal(out.mode, 'repair-skew');
  assert.equal(out.old, '1.2.3');
  assert.equal(out.new, '1.2.3');
  assert.equal(out.changed_count, 1);
  assert.deepEqual(out.files.map(({ rel, old, changed, skewed }) => ({ rel, old, changed, skewed })), [
    { rel: 'package.json', old: '1.2.3', changed: false, skewed: false },
    { rel: 'plugin.json', old: '1.1.0', changed: true, skewed: true },
  ]);
  assert.equal(read(root, 'plugin.json'), json(manifest('1.2.3', 'plugin')));
  assert.equal(git(root, 'status', '--porcelain'), ' M plugin.json');
  assert.equal(sha(root), head);
});

test('repair works beside other uncommitted work, and has nothing left to do the second time', (t) => {
  const root = skewed_repo(t);
  write(root, { 'draft.md': 'Work in progress.\n' });
  assert.equal(engine(root, '--repair-skew').out.changed_count, 1);
  const before = fingerprint(root);
  const { out } = engine(root, '--repair-skew');
  assert.equal(out.changed_count, 0);
  assert.deepEqual(out.files.map(({ skewed }) => skewed), [false, false]);
  assert.deepEqual(fingerprint(root), before);
});

test('repair hands a driver the version that is current', (t) => {
  const root = scratch_repo(t, {
    files: {
      'package.json': manifest('1.2.3'),
      VERSION: '1.1.0\n',
      'scripts/driver.sh': '#!/bin/sh\necho "$1" > VERSION\necho VERSION\n',
    },
    config: { targets: [PACKAGE], driver: './scripts/driver.sh' },
  });
  assert.equal(engine(root, '--repair-skew').out.new, '1.2.3');
  assert.equal(read(root, 'VERSION'), '1.2.3\n');
  assert.equal(read(root, 'package.json'), json(manifest('1.2.3')));
});

// ---------------------------------------------------------------- init

// `init` on a repository, once it's known to have changed nothing.
function detect(root) {
  const before = fingerprint(root);
  const { status, out } = engine(root, 'init');
  assert.deepEqual(fingerprint(root), before);
  assert.equal(status, 0);
  assert.equal(out.mode, 'init');
  return out;
}

test('init needs no config, no release and no clean tree', (t) => {
  const root = scratch_repo(t, { files: { 'package.json': manifest('0.0.0') }, commits: [] });
  write(root, { 'draft.md': 'Work in progress.\n' });
  const { existing, candidates, markers } = detect(root);
  assert.deepEqual(existing, { config: null, notes: null, bespoke_skill: null, changelog: null });
  assert.deepEqual(candidates.package_json, { version: '0.0.0', workspaces: null });
  assert.equal(candidates.plugin_json, null);
  assert.equal(candidates.marketplace_json, null);
  assert.deepEqual(markers, {
    last_v_tag: null, last_v_commit: null, last_chore_release: null, last_chore_bump: null, has_remote: false,
  });
});

test('init reports a config it can read, one it cannot, the notes and a hand-written skill', (t) => {
  const files = { 'package.json': manifest('1.2.3'), '.claude/version.md': 'Notes.\n', '.claude/skills/version/SKILL.md': 'Bump it.\n' };
  const { existing } = detect(scratch_repo(t, { files, config: { targets: [PACKAGE] } }));
  assert.equal(existing.config, 'valid');
  assert.equal(existing.notes, '.claude/version.md');
  assert.equal(existing.bespoke_skill, '.claude/skills/version/SKILL.md');
  assert.equal(detect(scratch_repo(t, { files, config: '{ "targets": [' })).existing.config, 'invalid');
});

test('init finds a version in each manifest and package', (t) => {
  const { candidates } = detect(scratch_repo(t, {
    files: {
      'package.json': { ...manifest('1.2.3'), workspaces: ['packages/*'] },
      '.claude-plugin/plugin.json': manifest('1.2.2', 'plugin'),
      '.claude-plugin/marketplace.json': { name: 'catalog', metadata: { version: '1.2.1' } },
      'packages/b/package.json': manifest('1.2.0', 'b'),
      'packages/a/package.json': { name: 'a' },
      'packages/a/src/version.ts': "export const version = '1.2.3';\n",
    },
  }));
  assert.deepEqual(candidates.package_json, { version: '1.2.3', workspaces: ['packages/*'] });
  assert.deepEqual(candidates.plugin_json, { version: '1.2.2' });
  assert.deepEqual(candidates.marketplace_json, { metadata_version: '1.2.1' });
  assert.deepEqual(candidates.package_manifests, [
    { rel: 'packages/a/package.json', version: null },
    { rel: 'packages/b/package.json', version: '1.2.0' },
  ]);
  assert.deepEqual(candidates.version_ts, ['packages/a/src/version.ts']);
});

test('init finds a version constant in the root or src, one for each file, as its line reads', (t) => {
  const { candidates } = detect(scratch_repo(t, {
    files: {
      'main.odin': 'package main\n\nVERSION :: "1.2.3"\nOLD_VERSION :: "1.2.2"\n',
      'src/__init__.py': "__version__ = '1.2.3'\n",
      'src/version.ts': '  export const version = "1.2.3";\n',
      'src/other.ts': 'const version = "1.2.3";\n',
      'lib/deep.py': "__version__ = '1.2.3'\n",
      'notes.md': 'VERSION :: "1.2.3"\n',
    },
  }));
  assert.deepEqual(candidates.version_constants, [
    { rel: 'main.odin', line: 'VERSION :: "1.2.3"' },
    { rel: 'src/__init__.py', line: "__version__ = '1.2.3'" },
    { rel: 'src/version.ts', line: 'export const version = "1.2.3";' },
  ]);
});

test('init reports the newest release each convention left, and whether there is a remote', (t) => {
  const root = scratch_repo(t, {
    files: { 'package.json': manifest('1.2.3') },
    commits: ['chore: bump version to 1.0.0', 'chore: release 1.1.0', { subject: 'v1.2.3', tag: 'v1.2.3' }, 'fix: repair search'],
  });
  add_remote(root);
  assert.deepEqual(detect(root).markers, {
    last_v_tag: 'v1.2.3',
    last_v_commit: `${sha(root, 'HEAD~1')} v1.2.3`,
    last_chore_release: `${sha(root, 'HEAD~2')} chore: release 1.1.0`,
    last_chore_bump: `${sha(root, 'HEAD~3')} chore: bump version to 1.0.0`,
    has_remote: true,
  });
});
