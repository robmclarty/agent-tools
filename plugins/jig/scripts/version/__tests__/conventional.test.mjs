// Tests for `changelog.draft: "conventional"`: a section made of the commits themselves, with
// nothing left for the model.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MARKERS, extract_section, list_commits } from '../lib/changelog.mjs';
import { expand_config } from '../lib/config.mjs';
import { engine, read, scratch_repo } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

const COMMITS = [
  'docs: explain export',
  'feat(cli): add export',
  'fix: quote names',
  'Tidy up',
  'feat!: drop the old flag',
  'perf(parser): read once',
];

// What the engine makes of COMMITS, and what it says about them.
function drafted(t, changelog, files = {}) {
  const root = scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '0.3.0' }, ...files },
    config: { targets: [PACKAGE], changelog: { draft: 'conventional', ...changelog } },
    commits: ['v0.3.0', ...COMMITS],
  });
  const { out } = engine(root, 'minor');
  assert.equal(out.mode, 'planned', out.message);
  const text = read(root, 'CHANGELOG.md');
  assert.equal(text.split('\n')[out.changelog.line - 1], out.changelog.heading);
  return { ...out.changelog, text, notes: extract_section(text, /^## .*0\.4\.0/) };
}

// ---------------------------------------------------------------- the list

const LISTS = {
  'without sections: features, fixes, the rest': [{ style: 'flat' }, `- Add export
- **Breaking:** Drop the old flag
- Quote names
- Explain export
- Tidy up
- Read once`],
  'under the sections their types belong in': [{ style: 'sections' }, `### Added

- Add export
- **Breaking:** Drop the old flag

### Changed

- Tidy up
- Read once

### Fixed

- Quote names

### Internal

- Explain export`],
  'with labels, and without a section for some': [{ style: 'keep-a-changelog', sectionStyle: 'labels' }, `- **Added:** Add export
- **Added:** **Breaking:** Drop the old flag
- **Changed:** Explain export
- **Changed:** Tidy up
- **Changed:** Read once
- **Fixed:** Quote names`],
  'in the sections a repository has made up': [{ sections: ['Added', 'Other'] }, `### Added

- Add export
- **Breaking:** Drop the old flag

### Other

- Explain export
- Quote names
- Tidy up
- Read once`],
};

for (const [name, [changelog, notes]] of Object.entries(LISTS)) {
  test(`the commits are listed ${name}`, (t) => {
    const { marker, ...section } = drafted(t, changelog);
    assert.equal(section.notes, notes);
    assert.equal(marker, null);
    assert.ok(!section.text.includes('<!-- version:'));
  });
}

test('a subject that says nothing but its type is not a type', () => {
  const { changelog } = expand_config({ targets: [PACKAGE], changelog: { style: 'flat' } });
  const commit = { subject: 'fix:', body: '', type: null, breaking: false };
  assert.equal(list_commits([commit], changelog), '- Fix:');
});

// ---------------------------------------------------------------- an Unreleased section

test('an empty Unreleased section takes the list', (t) => {
  const { action, marker, notes } = drafted(t, { style: 'flat' }, { 'CHANGELOG.md': '# Changelog\n\n## Unreleased\n\n### Added\n\n## 0.3.0\n\n- Start.\n' });
  assert.equal(action, 'promote');
  assert.equal(marker, null);
  assert.match(notes, /^- Add export/);
});

test('entries somebody wrote stay, and still have to be held against the commits', (t) => {
  const { action, marker, notes } = drafted(t, { style: 'flat' }, { 'CHANGELOG.md': '# Changelog\n\n## Unreleased\n\n- Export, at last.\n' });
  assert.equal(action, 'promote');
  assert.equal(marker, MARKERS.review);
  assert.equal(notes, `- Export, at last.\n\n${MARKERS.review}`);
});
