// Pins v1: what a config means for the rest of a release. v1 hands these over as `settings`
// and the skill acts on them, so the facts here are the ones the skill's words produce.
// (v1-files.test.mjs says what these suites are for and what they leave out.)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bumped, read, scratch_repo } from './helpers/repo.mjs';

const TARGETS = [{ type: 'json', path: 'package.json', key: 'version' }];

function repo_with(t, config, files = {}) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' }, ...files },
    config: { targets: TARGETS, ...config },
  });
}

test('targets alone are enough: a v subject, dated sections, no check and nothing pushed', (t) => {
  const release = bumped(repo_with(t, {}), 'minor');
  assert.equal(release.subject, 'v1.3.0');
  assert.equal(release.heading, '## v1.3.0 — {date}');
  assert.equal(release.verify, null);
  assert.deepEqual(release.push, { branch: false, tag: false, confirm: false });
  assert.equal(release.notes, null);
});

const HEADINGS = {
  sections: '## v1.3.0 — {date}',
  'keep-a-changelog': '## [1.3.0] - {date}',
  flat: '## 1.3.0',
};

for (const [style, heading] of Object.entries(HEADINGS)) {
  test(`a ${style} changelog heads the release "${heading}"`, (t) => {
    const root = repo_with(t, { changelog: { style } }, { 'CHANGELOG.md': '# Changelog\n\n## v1.2.3 — 2026-01-01\n\n- Start.\n' });
    assert.equal(bumped(root, 'minor').heading, heading);
  });
}

test('the tag is on or off as the config says, and named v and the version whatever the subject is', (t) => {
  const marker = { commit: 'chore: release {version}' };
  assert.equal(bumped(repo_with(t, { marker: { ...marker, tag: true } }), 'patch').tag, 'v1.2.4');
  assert.equal(bumped(repo_with(t, { marker: { ...marker, tag: false } }), 'patch').tag, null);
});

test('the check and the pushes are the ones the config names', (t) => {
  const release = bumped(repo_with(t, {
    verify: 'pnpm check --only docs,links,spell',
    publish: { pushTag: true, confirm: true },
  }), 'patch');
  assert.equal(release.verify, 'pnpm check --only docs,links,spell');
  assert.deepEqual(release.push, { branch: false, tag: true, confirm: true });
});

test("the repository's own notes come along when it has some", (t) => {
  const root = repo_with(t, {}, { '.claude/version.md': '# Releasing\n\nThe tag starts nothing.\n' });
  assert.equal(bumped(root, 'patch').notes, read(root, '.claude/version.md'));
});
