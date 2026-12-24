// Tests for what `init` works out for a config beyond v1's report: the headings, how CI finds
// the notes, the literals for versions outside JSON, the lockfiles and the voice. What it
// proposes is tried out where it can be: the config made from it has to fit.
// (`v1-repair-init.test.mjs` holds the rest of the report.)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bumped, engine, fingerprint, read, scratch_repo, write } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

function repo_with(t, files, commits = []) {
  return scratch_repo(t, { files: { 'package.json': { name: 'example', version: '0.2.0' }, ...files }, commits });
}

function detect(root) {
  const before = fingerprint(root);
  const { status, out } = engine(root, 'init');
  assert.equal(status, 0);
  assert.equal(out.mode, 'init', out.message);
  assert.deepEqual(fingerprint(root), before);
  return out;
}

function log(...headings) {
  return { 'CHANGELOG.md': `# Changelog\n\n${headings.map((heading) => `${heading}\n\n- Words.\n`).join('\n')}` };
}

// ---------------------------------------------------------------- the headings

// The headings in a changelog, the newest first, and the templates they come from. Between
// them these are the shapes of every changelog that the configs in use were written for.
const SHAPES = {
  'a v and a date': [['## v0.2.0 — 2026-01-02', '## v0.1.0 — 2026-01-01'], '## v{version} — {date}', null],
  'brackets and a date': [['## [0.2.0] - 2026-01-02', '## [0.1.0] - 2026-01-01'], '## [{version}] - {date}', null],
  'brackets below an Unreleased section': [['## [Unreleased]', '## [0.2.0] - 2026-01-02', '## [0.1.0] - 2026-01-01'], '## [{version}] - {date}', null],
  'a version alone': [['## 0.2.0', '## 0.1.0'], '## {version}', null],
  'a version alone, after an entry for several': [['## 0.2.0', '## 0.1.0', '## 0.0.x'], '## {version}', null],
  'a version and a date': [['## 0.2.0 — 2026-01-02', '## 0.1.0 — 2026-01-01'], '## {version} — {date}', null],
  'a first release in words': [['## v0.2.0 — 2026-01-02', '## v0.1.0 — initial release'], '## v{version} — {date}', '## v{version} — initial release'],
  'a first release in words and none after it': [['## v0.2.0 — initial release'], '## v{version} — {date}', '## v{version} — initial release'],
  'a first release in words and a date': [['## v0.2.0 — 2026-01-02', '## v0.1.0 — initial release — 2026-01-01'], '## v{version} — {date}', '## v{version} — initial release — {date}'],
  'a first release in words and a date, and none after it': [['## [0.2.0] - First release (2026-01-02)'], '## [{version}] - {date}', '## [{version}] - First release ({date})'],
  'a release candidate on top': [['## v0.2.0-rc.1 — 2026-01-02', '## v0.1.0 — 2026-01-01'], '## v{version} — {date}', null],
  'another style before this one': [['## [0.2.0] - 2026-01-02', '## v0.1.0'], '## [{version}] - {date}', null],
};

for (const [name, [headings, heading, initial_heading]] of Object.entries(SHAPES)) {
  test(`init reads the heading from a changelog with ${name}, and a config with it fits`, (t) => {
    const newest = /0\.2\.0(-rc\.1)?/.exec(headings.join())[0];
    const root = repo_with(t, log(...headings), ['v0.1.0', `v${newest}`]);
    const { changelog } = detect(root);
    assert.equal(changelog.heading, heading);
    assert.equal(changelog.initial_heading, initial_heading);
    write(root, { '.claude/version.json': { targets: [PACKAGE], changelog: { heading, initialHeading: initial_heading } } });
    assert.deepEqual(engine(root, 'doctor').out.findings, []);
  });
}

test('init has no heading to report before the first release', (t) => {
  for (const files of [{}, { 'CHANGELOG.md': '# Changelog\n' }, log('## Unreleased')]) {
    const { heading, initial_heading } = detect(repo_with(t, files)).changelog;
    assert.deepEqual({ heading, initial_heading }, { heading: null, initial_heading: null });
  }
});

test('init tells an Unreleased section with entries from one that is kept empty', (t) => {
  const state = (text) => detect(repo_with(t, { 'CHANGELOG.md': `# Changelog\n\n${text}## [0.2.0] - 2026-01-02\n\n- Words.\n` })).changelog.unreleased;
  assert.equal(state('## [Unreleased]\n\n### Added\n\n- Search.\n\n'), 'entries');
  assert.equal(state('## [Unreleased]\n\n### Added\n\n'), 'empty');
  assert.equal(state(''), null);
});

// ---------------------------------------------------------------- how CI finds the notes

const workflow = (awk) => `jobs:\n  release:\n    steps:\n      - run: |\n          VERSION="\${TAG#v}"\n${awk.map((line) => `          ${line}\n`).join('')}`;

const ANCHORS = {
  'the tag': [[`awk -v tag="$TAG" '`, `  $0 ~ "^## " tag "([ ]|$)" {found=1; next}`, `' CHANGELOG.md`], '^## {tag}([ ]|$)'],
  'the version': [[`awk -v ver="$VERSION" '`, `  $0 ~ "^## \\\\[" ver "\\\\]" {found=1; next}`, `' CHANGELOG.md`], '^## \\[{version}\\]'],
  'the version, cut from the tag in place': [[`awk -v ver="\${TAG#v}" '$0 ~ "^## " ver {found=1; next} found' CHANGELOG.md`], '^## {version}'],
  'nothing that can be read': [[`awk -v tag="$TAG" '$0 ~ "^##[[:space:]]" tag {found=1; next} found' CHANGELOG.md`], null],
  'nothing at all': [['gh release create "$TAG" --generate-notes'], null],
};

for (const [name, [awk, pattern]] of Object.entries(ANCHORS)) {
  test(`init reads what CI finds the notes by: ${name}`, (t) => {
    const path = '.github/workflows/release.yml';
    const { anchor } = detect(repo_with(t, { [path]: workflow(awk) })).changelog;
    assert.deepEqual(anchor, pattern === null ? null : { path, pattern });
  });
}

// ---------------------------------------------------------------- versions outside JSON

const plist = (version, between = '') => `<plist>\n<dict>\n\t<key>CFBundleShortVersionString</key>${between}<string>${version}</string>\n\t<key>CFBundleVersion</key><string>4</string>\n</dict>\n</plist>\n`;

test("init finds an app's version in its Info.plist, wherever that is and however it is laid out", (t) => {
  const root = repo_with(t, {
    'Info.plist': plist('0.2.0'),
    'apps/example/App/Info.plist': plist('0.1.9', '\n\t'),
    'apps/other/Info.plist': plist('0'),
    'launchd/example.plist': '<plist><dict><key>Label</key><string>example</string></dict></plist>\n',
    'build/Info.plist': plist('0.0.1'),
    '.gitignore': 'build/\n',
  });
  const { info_plists } = detect(root).candidates;
  assert.deepEqual(info_plists, [
    { rel: 'Info.plist', version: '0.2.0', match: '<key>CFBundleShortVersionString</key><string>{semver}</string>' },
    { rel: 'apps/example/App/Info.plist', version: '0.1.9', match: '<key>CFBundleShortVersionString</key>\n\t<string>{semver}</string>' },
  ]);
});

const PYPROJECTS = {
  'the name above it': ['[project]\nname = "example"\nversion = "0.2.0"\n', 'name = "example"\nversion = "{semver}"'],
  'nothing above it': ['[project]\nversion = "0.2.0"\nname = "example"\n', '[project]\nversion = "{semver}"'],
  'something else above it': ['[project]\nname = "example"\ndescription = "One."\nversion = "0.2.0"\n', 'description = "One."\nversion = "{semver}"'],
  "a tool's own version ahead of it": ['[tool.other]\nversion = "9.9.9"\n\n[project]\nname = "example"\nversion = "0.2.0"\n', 'name = "example"\nversion = "{semver}"'],
  'settings for tools alone': ['[tool.other]\nversion = "9.9.9"\n', null],
  'a version that is worked out elsewhere': ['[project]\nname = "example"\ndynamic = ["version"]\n', null],
};

for (const [name, [text, match]] of Object.entries(PYPROJECTS)) {
  test(`init reads a pyproject.toml with ${name}`, (t) => {
    const root = scratch_repo(t, { files: { 'pyproject.toml': text }, commits: [] });
    const { pyproject } = detect(root).candidates;
    assert.deepEqual(pyproject, match === null ? null : { version: '0.2.0', match });
  });
}

test('a literal that init reports is one that a target can use', (t) => {
  const project = '[tool.other]\nversion = "0.2.0"\n\n[project]\nname = "example"\ndescription = "One."\nversion = "0.2.0"\n';
  const files = { 'pyproject.toml': project, 'native/Info.plist': plist('0.2.0', '\n\t') };
  const { pyproject, info_plists: [app] } = detect(scratch_repo(t, { files })).candidates;
  const targets = [
    { type: 'regex', path: 'pyproject.toml', match: pyproject.match },
    { type: 'regex', path: app.rel, match: app.match },
  ];
  const root = scratch_repo(t, { files, config: { targets }, commits: ['v0.2.0', 'feat: add export'] });
  assert.equal(bumped(root, 'minor').new, '0.3.0');
  assert.equal(read(root, 'pyproject.toml'), project.replace(/0\.2\.0(?="\n$)/, '0.3.0'));
  assert.equal(read(root, 'native/Info.plist'), plist('0.3.0', '\n\t'));
});

// ---------------------------------------------------------------- lockfiles and voice

test('init reports each place in a lockfile that needs a target, with what it holds now', (t) => {
  const { lockfiles } = detect(repo_with(t, {
    'package-lock.json': { name: 'example', version: '0.1.0', packages: { '': { name: 'example', version: '0.1.0' }, 'node_modules/other': { version: '9.9.9' } } },
    'pyproject.toml': PYPROJECTS['the name above it'][0],
    'uv.lock': 'version = 1\n\n[[package]]\nname = "example"\nversion = "0.2.0"\nsource = { editable = "." }\n',
  }));
  assert.deepEqual(lockfiles, [
    { manifest: 'package.json', target: { type: 'json', path: 'package-lock.json', key: 'version' }, version: '0.1.0' },
    { manifest: 'package.json', target: { type: 'json', path: 'package-lock.json', key: ['packages', '', 'version'] }, version: '0.1.0' },
    { manifest: 'pyproject.toml', target: { type: 'regex', path: 'uv.lock', match: 'name = "example"\nversion = "{semver}"' }, version: '0.2.0' },
  ]);
});

test('init reports no lockfile that has no version of its own, or that it cannot read', (t) => {
  assert.deepEqual(detect(repo_with(t, { 'package-lock.json': { lockfileVersion: 3, packages: {} } })).lockfiles, []);
  assert.deepEqual(detect(repo_with(t, { 'package-lock.json': '{ "version": ' })).lockfiles, []);
  assert.deepEqual(detect(repo_with(t, { 'pnpm-lock.yaml': 'lockfileVersion: 9\n' })).lockfiles, []);
});

test('init reports the exemplars that a release would be written after', (t) => {
  const files = { 'docs/voice/one.md': 'Plain words.\n', 'checkride.config.json': { checks: { prose: { exemplars: 'docs/voice' } } } };
  assert.equal(detect(repo_with(t, files)).voice, 'docs/voice');
  assert.equal(detect(repo_with(t, {})).voice, null);
});
