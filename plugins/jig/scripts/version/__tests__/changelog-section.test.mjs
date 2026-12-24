// Tests for a release's section in the changelog: where it goes, what is left in it for the
// model, and that CI finds the notes under it.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  MARKERS, add_reference, extract_section, heading_anchor, place_section, render_heading,
} from '../lib/changelog.mjs';
import { expand_config } from '../lib/config.mjs';
import { engine, read, refused, scratch_repo } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };
const { draft, review } = MARKERS;

const changelog_config = (changelog) => expand_config({ targets: [PACKAGE], changelog }).changelog;

// ---------------------------------------------------------------- where it goes

const NEW = '## [1.3.0] - 2026-01-02';
const OLD = '## [1.2.3] - 2026-01-01\n\n- Start.\n';

// Each `name: [the file before, the file after, what is said of it, how]`.
const PLACES = {
  'there is no file': [null, `# Changelog\n\n${NEW}\n\n${draft}\n`, { action: 'create', line: 3, marker: draft }],
  'the file is empty': ['\n', `# Changelog\n\n${NEW}\n\n${draft}\n`, { action: 'create', line: 3, marker: draft }],
  'there is no file, and the config has a preamble': [
    null, `# Example\n\nEvery change.\n\n${NEW}\n\n${draft}\n`,
    { action: 'create', line: 5, marker: draft }, { preamble: '# Example\n\nEvery change.\n' },
  ],
  'there is no file, and the config wants no preamble': [
    null, `${NEW}\n\n${draft}\n`, { action: 'create', line: 1, marker: draft }, { preamble: '' },
  ],
  'the first entry is a release': [
    `# Changelog\n\nEvery change.\n\n${OLD}`, `# Changelog\n\nEvery change.\n\n${NEW}\n\n${draft}\n\n${OLD}`,
    { action: 'insert', line: 5, marker: draft },
  ],
  'the first release is right below the title': [
    `# Changelog\n${OLD}`, `# Changelog\n\n${NEW}\n\n${draft}\n\n${OLD}`, { action: 'insert', line: 3, marker: draft },
  ],
  'the file starts with a release': [OLD, `${NEW}\n\n${draft}\n\n${OLD}`, { action: 'insert', line: 1, marker: draft }],
  'there are no entries': [
    '# Changelog\n\nEvery change.\n', `# Changelog\n\nEvery change.\n\n${NEW}\n\n${draft}\n`,
    { action: 'insert', line: 5, marker: draft },
  ],
  'there is only a title, without a newline': [
    '# Changelog', `# Changelog\n\n${NEW}\n\n${draft}\n`, { action: 'insert', line: 3, marker: draft },
  ],
  'the first entry is an Unreleased section': [
    `# Changelog\n\n## [Unreleased]\n\n### Added\n\n- Search.\n\n${OLD}`,
    `# Changelog\n\n${NEW}\n\n### Added\n\n- Search.\n\n${review}\n\n${OLD}`,
    { action: 'promote', line: 3, marker: review },
  ],
  'the first entry is an Unreleased section, and the config keeps one': [
    `# Changelog\n\n## [Unreleased]\n\n- Search.\n\n${OLD}`,
    `# Changelog\n\n## [Unreleased]\n\n${NEW}\n\n- Search.\n\n${review}\n\n${OLD}`,
    { action: 'promote', line: 5, marker: review }, { unreleased: { keepEmpty: true } },
  ],
  'the Unreleased section has nothing in it but subheadings': [
    `# Changelog\n\n## [Unreleased]\n\n### Added\n\n### Fixed\n\n${OLD}`, `# Changelog\n\n${NEW}\n\n${draft}\n\n${OLD}`,
    { action: 'promote', line: 3, marker: draft },
  ],
  'the Unreleased section is the only entry': [
    '# Changelog\n\n## Unreleased\n\n- Search.\n', `# Changelog\n\n${NEW}\n\n- Search.\n\n${review}\n`,
    { action: 'promote', line: 3, marker: review },
  ],
  'link references close the file': [
    '# Changelog\n\n## [Unreleased]\n\n- Search.\n\n[unreleased]: https://example.com/next\n',
    `# Changelog\n\n${NEW}\n\n- Search.\n\n${review}\n\n[unreleased]: https://example.com/next\n`,
    { action: 'promote', line: 3, marker: review },
  ],
  'link references are all there is below an empty Unreleased section': [
    '# Changelog\n\n## [Unreleased]\n\n[unreleased]: https://example.com/next\n',
    `# Changelog\n\n${NEW}\n\n${draft}\n\n[unreleased]: https://example.com/next\n`,
    { action: 'promote', line: 3, marker: draft },
  ],
  'a candidate finds an Unreleased section': [
    `# Changelog\n\n## [Unreleased]\n\n- Search.\n\n${OLD}`,
    `# Changelog\n\n## [Unreleased]\n\n- Search.\n\n${NEW}\n\n${draft}\n\n${OLD}`,
    { action: 'insert', line: 7, marker: draft }, { kind: 'prerelease', unreleased: { keepEmpty: true } },
  ],
  'a candidate finds nothing but an Unreleased section': [
    '# Changelog\n\n## Unreleased\n\n- Search.\n', `# Changelog\n\n## Unreleased\n\n- Search.\n\n${NEW}\n\n${draft}\n`,
    { action: 'insert', line: 7, marker: draft }, { kind: 'prerelease' },
  ],
  'the body is there already': [
    `# Changelog\n\n${OLD}`, `# Changelog\n\n${NEW}\n\n- Search.\n- Filters.\n\n${OLD}`,
    { action: 'insert', line: 3, marker: null }, { body: '- Search.\n- Filters.' },
  ],
};

for (const [name, [before, after, says, { kind = 'release', body = null, ...changelog } = {}]] of Object.entries(PLACES)) {
  test(`the section finds its place when ${name}`, () => {
    const { text, ...rest } = place_section(before, { heading: NEW, kind, body }, changelog_config(changelog));
    assert.equal(text, after);
    assert.deepEqual(rest, says);
    assert.equal(text.split('\n')[says.line - 1], NEW);
  });
}

// ---------------------------------------------------------------- link references

const LINK = '[1.3.0]: https://example.com/1.3.0';
const REFERENCES = {
  "above the last release's": [`${OLD}\n[1.2.3]: https://example.com/1.2.3\n[1.2.2]: https://example.com/1.2.2\n`, `${OLD}\n${LINK}\n[1.2.3]: https://example.com/1.2.3\n[1.2.2]: https://example.com/1.2.2\n`],
  'below the one for an Unreleased section': [`${OLD}\n[unreleased]: https://example.com/next\n[v1.2.3]: https://example.com/1.2.3\n`, `${OLD}\n[unreleased]: https://example.com/next\n${LINK}\n[v1.2.3]: https://example.com/1.2.3\n`],
  'after the others when no release has one': [`${OLD}\n[semver]: https://semver.org\n`, `${OLD}\n[semver]: https://semver.org\n${LINK}\n`],
  'at the end when there are none': [OLD, `${OLD}\n${LINK}\n`],
};

for (const [name, [before, after]] of Object.entries(REFERENCES)) {
  test(`a release's link reference goes ${name}`, () => {
    assert.equal(add_reference(before, '1.3.0', 'https://example.com/1.3.0'), after);
  });
}

// ---------------------------------------------------------------- what CI finds

// The awk programs that release workflows take the notes out with, each with the headings it
// is meant for.
const print_after = (pattern) => `$0 ~ ${pattern} {found=1; next} found && /^## / {exit} found {print}`;
const WORKFLOWS = {
  '## [{version}] - {date}': ['1.3.0', String.raw`"^## \\[" name "\\]"`],
  '## v{version} — {date}': ['v1.3.0', '"^## " name "([ ]|$)"'],
  '## {version}': ['1.3.0', '"^## " name "([ ]|$)"'],
  '## {version} — {date}': ['1.3.0', '"^## " name "([ ]|$)"'],
};

for (const [heading, [name, pattern]] of Object.entries(WORKFLOWS)) {
  test(`the notes under "${heading}" are the ones CI's awk prints`, () => {
    const changelog = changelog_config({ heading });
    const values = { version: '1.3.0', tag: 'v1.3.0', date: '2026-01-02' };
    const release = { heading: render_heading(changelog, values, false), kind: 'release', body: '### Added\n\n- Search.' };
    const older = render_heading(changelog, { version: '1.2.3', tag: 'v1.2.3', date: '2026-01-01' }, false);
    const { text } = place_section(`# Changelog\n\n${older}\n\n- Start.\n`, release, changelog);
    const awk = spawnSync('awk', ['-v', `name=${name}`, print_after(pattern)], { input: text, encoding: 'utf8' });
    assert.equal(awk.stdout.trim(), '### Added\n\n- Search.', awk.stderr);
    assert.equal(extract_section(text, heading_anchor(changelog, values)), awk.stdout.trim());
  });
}

test('without the heading there are no notes', () => {
  assert.equal(extract_section(`# Changelog\n\n${OLD}`, /^## \[1\.3\.0\]/), null);
});

const LOST = {
  "the first release's heading starts in another way": { initialHeading: '## First release, {version}' },
  "the config's own pattern doesn't match": { extract: '^## Release {version}' },
};

for (const [name, changelog] of Object.entries(LOST)) {
  test(`config: a heading that CI would miss stops the release when ${name}`, (t) => {
    const { type, message } = refused(scratch_repo(t, {
      files: { 'package.json': { name: 'example', version: '0.0.0' } },
      config: { targets: [PACKAGE], changelog },
      commits: ['feat: add search'],
    }), 'minor');
    assert.equal(type, 'config');
    assert.match(message, /changelog\.(heading|extract)/);
  });
}

// ---------------------------------------------------------------- in a repository

test('a bump writes the section, says where, and leaves the rest of the file alone', (t) => {
  const root = scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' }, 'CHANGELOG.md': `# Changelog\n\n${OLD}\n[1.2.3]: https://example.com/1.2.3\n` },
    config: { targets: [PACKAGE], changelog: { style: 'keep-a-changelog', linkRef: 'https://example.com/{version}' } },
  });
  const { date, changelog } = engine(root, 'minor').out;
  const heading = `## [1.3.0] - ${date}`;
  assert.deepEqual(changelog, { path: 'CHANGELOG.md', existed: true, action: 'insert', heading, line: 3, marker: draft });
  assert.equal(read(root, 'CHANGELOG.md'), `# Changelog\n\n${heading}\n\n${draft}\n\n${OLD}\n${LINK}\n[1.2.3]: https://example.com/1.2.3\n`);
});

test('a changelog that is not there yet is made where the config says, folder and all', (t) => {
  const root = scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' } },
    config: { targets: [PACKAGE], changelog: { path: 'docs/history/CHANGELOG.md' } },
  });
  const { changelog } = engine(root, 'patch').out;
  assert.equal(changelog.existed, false);
  assert.equal(read(root, 'docs/history/CHANGELOG.md'), `# Changelog\n\n${changelog.heading}\n\n${draft}\n`);
});
