// Pins v1: every shape of config in use, end to end as far as the engine goes.
//
// fixtures/configs/ holds one file for each shape that a repository releasing with /version
// has today, as it was written for v1 and with its names made up. Each is loaded as it is,
// into a repository of its shape, and has to go on giving the same version files, release
// subject, tag, heading, check and pushes.
// (v1-files.test.mjs says what these suites are for and what they leave out.)

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { bumped, changed_files, json, read, scratch_repo, sha } from './helpers/repo.mjs';

const CONFIGS = new URL('./fixtures/configs/', import.meta.url);

const manifest = (version, name = 'example') => json({ name, version, private: true });
const plist = (version) => `<plist version="1.0">
<dict>
    <key>CFBundleShortVersionString</key><string>${version}</string>
    <key>CFBundleVersion</key><string>1</string>
</dict>
</plist>
`;
const pyproject = (version) => `[project]\nname = "example"\nversion = "${version}"\nrequires-python = ">=3.11"\n`;
const uv_lock = (version) => `version = 1\n\n[[package]]\nname = "example"\nversion = "${version}"\nsource = { virtual = "." }\n\n[[package]]\nname = "pytest"\nversion = "1.2.3"\n`;
const catalog = (version) => json({ name: 'example', metadata: { description: 'A catalog.', version }, plugins: [] });

const UNRELEASED = '# Changelog\n\n## [Unreleased]\n\n### Added\n\n- Search.\n\n## [1.2.3] - 2026-01-01\n\n### Added\n\n- Start.\n';
const NO_PUSH = { branch: false, tag: false, confirm: false };

// For each shape: `files` at a version, how the last release was marked, and what the next
// one, 1.3.0, has to come to.
const SHAPES = {
  'one-package': {
    files: (version) => ({ 'package.json': manifest(version) }),
    last: { subject: 'v1.2.3', tag: 'v1.2.3' },
    subject: 'v1.3.0',
    tag: 'v1.3.0',
    heading: '## v1.3.0 — {date}',
    verify: 'pnpm check --only docs,links,spell',
    push: { branch: true, tag: true, confirm: false },
  },
  untagged: {
    files: (version) => ({ 'package.json': manifest(version) }),
    last: 'v1.2.3',
    subject: 'v1.3.0',
    tag: null,
    heading: '## v1.3.0 — {date}',
    verify: null,
    push: NO_PUSH,
  },
  'conventional-untagged': {
    files: (version) => ({ 'package.json': manifest(version) }),
    last: 'chore(release): release 1.2.3',
    subject: 'chore(release): release 1.3.0',
    tag: null,
    heading: '## v1.3.0 — {date}',
    verify: 'pnpm check',
    push: NO_PUSH,
  },
  'tags-lead': {
    files: (version) => ({ 'package.json': manifest(version) }),
    last: { subject: 'chore(release): bump Example to v1.2.3', tag: 'v1.2.3' },
    subject: 'v1.3.0',
    tag: 'v1.3.0',
    heading: '## v1.3.0 — {date}',
    verify: 'pnpm check --only docs,links,spell,prose,prose-health --bail',
    push: { branch: false, tag: true, confirm: false },
  },
  'two-manifests': {
    files: (version) => ({ 'package.json': manifest(version), '.claude-plugin/plugin.json': manifest(version, 'plugin') }),
    last: { subject: 'v1.2.3', tag: 'v1.2.3' },
    subject: 'v1.3.0',
    tag: 'v1.3.0',
    heading: '## v1.3.0 — {date}',
    verify: null,
    push: NO_PUSH,
  },
  workspace: {
    files: (version) => ({
      'package.json': manifest(version),
      'packages/one/package.json': manifest(version, 'one'),
      'packages/two/package.json': manifest(version, 'two'),
    }),
    last: { subject: 'v1.2.3', tag: 'v1.2.3' },
    subject: 'v1.3.0',
    tag: 'v1.3.0',
    heading: '## v1.3.0 — {date}',
    verify: null,
    push: NO_PUSH,
  },
  'app-and-constant': {
    files: (version) => ({
      'package.json': manifest(version),
      'apps/example/package.json': manifest(version, 'app'),
      'apps/example/src/index.ts': `export const NAME = 'example';\nexport const VERSION = '${version}';\n`,
    }),
    last: 'chore: release 1.2.3',
    subject: 'chore: release 1.3.0',
    tag: null,
    heading: '## v1.3.0 — {date}',
    verify: 'pnpm check --only docs,links,spell',
    push: NO_PUSH,
  },
  'kept-unreleased': {
    files: (version) => ({ 'package.json': manifest(version) }),
    changelog: UNRELEASED,
    last: { subject: 'v1.2.3', tag: 'v1.2.3' },
    subject: 'v1.3.0',
    tag: 'v1.3.0',
    heading: '## [1.3.0] - {date}',
    verify: 'pnpm check --only docs,links,spell,anchors --bail',
    push: { branch: false, tag: true, confirm: false },
  },
  'conventional-keep-a-changelog': {
    files: (version) => ({ 'package.json': manifest(version) }),
    last: { subject: 'chore(release): 1.2.3', tag: 'v1.2.3' },
    subject: 'chore(release): 1.3.0',
    tag: 'v1.3.0',
    heading: '## [1.3.0] - {date}',
    verify: null,
    push: NO_PUSH,
  },
  'catalog-flat': {
    files: (version) => ({ '.claude-plugin/marketplace.json': catalog(version) }),
    last: { subject: 'v1.2.3', tag: 'v1.2.3' },
    subject: 'v1.3.0',
    tag: 'v1.3.0',
    heading: '## 1.3.0',
    verify: null,
    push: { branch: false, tag: true, confirm: false },
  },
  plist: {
    files: (version) => ({ 'Info.plist': plist(version) }),
    last: { subject: 'v1.2.3', tag: 'v1.2.3' },
    subject: 'v1.3.0',
    tag: 'v1.3.0',
    heading: '## v1.3.0 — {date}',
    verify: 'mise exec -- checkride',
    push: { branch: true, tag: true, confirm: false },
  },
  'python-lockstep': {
    files: (version) => ({ 'package.json': manifest(version), 'pyproject.toml': pyproject(version), 'uv.lock': uv_lock(version) }),
    last: 'chore(release): bump Example to 1.2.3 and add changelog',
    subject: 'v1.3.0',
    tag: 'v1.3.0',
    heading: '## v1.3.0 — {date}',
    verify: 'pnpm check --only docs,links,spell,lockfile',
    push: NO_PUSH,
  },
};

test('every config fixture has a shape here, and every shape a fixture', () => {
  const fixtures = readdirSync(CONFIGS).map((name) => name.replace(/\.json$/, ''));
  assert.deepEqual(fixtures.sort(), Object.keys(SHAPES).sort());
});

for (const [name, shape] of Object.entries(SHAPES)) {
  test(`${name}: a v1 config gives the release it always gave`, (t) => {
    const root = scratch_repo(t, {
      files: { ...shape.files('1.2.3'), ...(shape.changelog ? { 'CHANGELOG.md': shape.changelog } : {}) },
      config: readFileSync(new URL(`${name}.json`, CONFIGS), 'utf8'),
      commits: ['feat: add search', shape.last, 'feat: add filters'],
    });
    const { files, notes, ...release } = bumped(root, 'minor');
    assert.deepEqual(release, {
      old: '1.2.3',
      new: '1.3.0',
      since: sha(root, 'HEAD~1'),
      subject: shape.subject,
      tag: shape.tag,
      heading: shape.heading,
      verify: shape.verify,
      push: shape.push,
    });
    const after = shape.files('1.3.0');
    assert.deepEqual(files, Object.keys(after).map((rel) => ({ rel, old: '1.2.3', changed: true, skewed: false })));
    assert.deepEqual(changed_files(root), Object.keys(after).sort());
    for (const [rel, text] of Object.entries(after)) assert.equal(read(root, rel), text, rel);
    assert.equal(notes, null);
  });
}
