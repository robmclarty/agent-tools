// Tests for `--dry-run`: it says what the release would say, and leaves no trace.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { commit, engine, fill_section, fingerprint, git, read, release, scratch_repo } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };
const HEAD = '# Changelog\n\n';
const STARTED = '## v1.2.3 — 2026-01-01\n\n- Start.\n';

function repo_with(t, { files, commits = ['v1.2.3', 'feat: add export', 'fix: quote names'], ...config } = {}) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' }, ...files },
    config: { targets: [PACKAGE], ...config },
    commits,
  });
}

// The dry run's answer, once it's sure that nothing changed.
function tried(root, ...args) {
  const before = fingerprint(root);
  const { status, out } = engine(root, ...args, '--dry-run');
  assert.deepEqual(fingerprint(root), before, 'a dry run changed something');
  assert.equal(status, 0);
  return out;
}

// What the engine leaves in the section, by where the section goes and who writes it.
const SECTIONS = {
  'in a new changelog': [{}, 'create', '<!-- version:draft -->'],
  'above the last one': [{ files: { 'CHANGELOG.md': `${HEAD}${STARTED}` } }, 'insert', '<!-- version:draft -->'],
  'in place of an Unreleased one': [
    { files: { 'CHANGELOG.md': `${HEAD}## Unreleased\n\n- Export.\n\n${STARTED}` } }, 'promote', '- Export.\n\n<!-- version:review -->',
  ],
  'as a list of the commits': [
    { changelog: { draft: 'conventional' } }, 'create', '### Added\n\n- Add export\n\n### Fixed\n\n- Quote names',
  ],
};

for (const [name, [config, action, expected]] of Object.entries(SECTIONS)) {
  test(`a dry run has the facts of the release that comes after it: a section ${name}`, (t) => {
    // One file that lags behind, and one that is there already.
    const at = (path, version) => [{ ...PACKAGE, path }, { [path]: { name: 'example', version } }];
    const [lagging, lagging_file] = at('plugin.json', '1.1.0');
    const [ahead, ahead_file] = at('app.json', '1.3.0');
    const root = repo_with(t, {
      ...config, files: { ...config.files, ...lagging_file, ...ahead_file }, targets: [PACKAGE, lagging, ahead],
    });
    const { mode, section, ...facts } = tried(root, 'minor');
    assert.equal(mode, 'dry-run');
    assert.equal(facts.changelog.action, action);
    assert.equal(section, expected);
    assert.deepEqual(facts.files.map(({ changed }) => changed), [true, true, false]);

    const { mode: next, ...planned } = engine(root, 'minor').out;
    assert.equal(next, 'planned');
    assert.deepEqual(planned, facts);
    assert.ok(read(root, 'CHANGELOG.md').includes(`${planned.changelog.heading}\n\n${section}\n`));
  });
}

// The harness asks git about the tree as well, so this looks at git's own files directly.
for (const args of [['patch', '--dry-run'], ['doctor'], ['init'], ['--repair-skew']]) {
  test(`${args.join(' ')} writes nothing in the git directory, not even git's notes on the files`, (t) => {
    const root = repo_with(t);
    const then = new Date('2026-01-01');
    utimesSync(join(root, 'package.json'), then, then);
    const kept = `${root}-git`;
    cpSync(join(root, '.git'), kept, { recursive: true });
    assert.notEqual(engine(root, ...args).out.mode, 'error');
    const { stdout, stderr } = spawnSync('diff', ['-r', kept, join(root, '.git')], { encoding: 'utf8' });
    assert.equal(`${stdout}${stderr}`, '');
  });
}

test('a driver is not run, and only the file that the engine writes is listed', (t) => {
  const root = repo_with(t, { files: { 'driver.sh': '#!/bin/sh\necho "$1" > made.txt\necho made.txt\n' }, driver: './driver.sh' });
  assert.deepEqual(tried(root, 'minor').files, [{ rel: 'package.json', old: '1.2.3', changed: true, skewed: false }]);
});

test('what would stop the release stops the dry run, with the same answer', (t) => {
  const tagged = repo_with(t);
  git(tagged, 'tag', 'v1.3.0');
  const breaking = repo_with(t, { commits: ['v1.2.3', 'feat!: drop the old flag'] });
  for (const [root, mode] of [[tagged, 'error'], [breaking, 'confirm']]) {
    const out = tried(root, 'minor');
    assert.equal(out.mode, mode);
    assert.deepEqual(engine(root, 'minor').out, out);
  }
});

test('a release that waits to be pushed still waits after a dry run', (t) => {
  const root = repo_with(t);
  fill_section(root, engine(root, 'patch').out, '- Export.');
  assert.equal(release(root, 'finish').out.mode, 'finished');
  commit(root, 'feat: add import');
  assert.equal(tried(root, 'minor').new, '1.3.0');
  assert.equal(JSON.parse(fingerprint(root).state).new, '1.2.4');
});
