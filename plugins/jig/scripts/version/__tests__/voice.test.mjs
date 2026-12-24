// Tests for what a repository says about its releases in its own words: the notes in
// .claude/version.md, and the exemplars of how its prose should sound.

import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { add_remote, commit, engine, fill_section, read, refused, release, scratch_repo } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

function repo_with(t, files, changelog) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' }, ...files },
    config: { targets: [PACKAGE], changelog, publish: { pushTag: true, pushBranch: true } },
  });
}

function planned(root) {
  const { out } = engine(root, 'patch');
  assert.equal(out.mode, 'planned', out.message);
  return out;
}

const checkride = (exemplars) => ({ checks: { prose: { use: 'vale', exemplars } } });
const NONE = { source: null, files: [], unread: [] };

// ---------------------------------------------------------------- notes

test("the repository's notes come word for word, or as null", (t) => {
  const notes = '# Releasing\n\nA tag starts the publish run. Approve it.\n';
  assert.equal(planned(repo_with(t, { '.claude/version.md': notes })).notes, notes);
  assert.equal(planned(repo_with(t, {})).notes, null);
});

// ---------------------------------------------------------------- where exemplars are found

// Two exemplars, a file of another kind, and a folder that is named like one.
const FOLDER = { 'docs/voice/b.md': 'Second.\n', 'docs/voice/a.md': 'First.\n', 'docs/voice/notes.txt': 'Not prose.\n', 'docs/voice/more.md/c.md': 'Deeper.\n' };
const IN_ORDER = [{ path: 'docs/voice/a.md', text: 'First.\n' }, { path: 'docs/voice/b.md', text: 'Second.\n' }];

const PLACES = {
  'a folder in the config': [FOLDER, { voice: 'docs/voice' }, { source: 'docs/voice', files: IN_ORDER, unread: [] }],
  'a file in the config': [FOLDER, { voice: 'docs/voice/b.md' }, { source: 'docs/voice/b.md', files: [IN_ORDER[1]], unread: [] }],
  "checkride's prose check": [{ ...FOLDER, 'checkride.config.json': checkride('docs/voice') }, {}, { source: 'docs/voice', files: IN_ORDER, unread: [] }],
  'the config ahead of checkride': [
    { ...FOLDER, 'own.md': 'Its own.\n', 'checkride.config.json': checkride('docs/voice') }, { voice: 'own.md' },
    { source: 'own.md', files: [{ path: 'own.md', text: 'Its own.\n' }], unread: [] },
  ],
  'nowhere': [FOLDER, {}, NONE],
  'nowhere, with a checkride that has no exemplars': [{ ...FOLDER, 'checkride.config.json': { checks: { docs: true } } }, {}, NONE],
  'nowhere, with a checkride that names a folder that is gone': [{ 'checkride.config.json': checkride('docs/gone') }, {}, NONE],
  'nowhere, with a checkride that does not parse': [{ 'checkride.config.json': '{ "checks": ' }, {}, NONE],
};

for (const [name, [files, changelog, voice]] of Object.entries(PLACES)) {
  test(`exemplars come from ${name}`, (t) => {
    assert.deepEqual(planned(repo_with(t, files, changelog)).voice, voice);
  });
}

test('config: exemplars that the config names have to be there', (t) => {
  const { type, message } = refused(repo_with(t, {}, { voice: 'docs/voice' }), 'patch');
  assert.equal(type, 'config');
  assert.match(message, /changelog\.voice.*docs\/voice/);
});

test('16 KB of exemplars go into the plan, and the rest is named', (t) => {
  const files = { 'voice/a.md': 'a'.repeat(9000), 'voice/b.md': 'b'.repeat(9000), 'voice/c.md': 'c'.repeat(7000) };
  const { voice } = planned(repo_with(t, files, { voice: 'voice' }));
  assert.deepEqual(voice.files.map(({ path }) => path), ['voice/a.md', 'voice/c.md']);
  assert.deepEqual(voice.unread, ['voice/b.md']);
});

test('a list of commits needs no voice', (t) => {
  assert.deepEqual(planned(repo_with(t, FOLDER, { voice: 'docs/voice', draft: 'conventional' })).voice, NONE);
});

// ---------------------------------------------------------------- never written

test('no call writes to an exemplar', (t) => {
  const root = repo_with(t, FOLDER, { voice: 'docs/voice' });
  add_remote(root);
  const folder = join(root, 'docs/voice');
  // A file that is written again, even with the same words, gets another time or inode.
  const look = () => readdirSync(folder).map((name) => {
    const { ino, mtimeMs, ctimeMs, mode } = statSync(join(folder, name));
    return { name, ino, mtimeMs, ctimeMs, mode };
  });
  const before = look();
  const finish = (body) => {
    fill_section(root, planned(root), body);
    return release(root, 'finish').out.mode;
  };
  engine(root, 'init');
  engine(root, '--repair-skew');
  planned(root);
  assert.equal(release(root, 'abort').out.mode, 'aborted');
  assert.equal(finish(''), 'invalid_changelog');
  assert.equal(release(root, 'abort').out.mode, 'aborted');
  assert.equal(finish('- Search.'), 'finished');
  assert.equal(release(root, 'push').out.mode, 'pushed');
  commit(root, 'chore: check every release', { files: { '.claude/version.json': { targets: [PACKAGE], verify: 'false', changelog: { voice: 'docs/voice' } } } });
  assert.equal(finish('- Search.'), 'verify_failed');
  assert.deepEqual(look(), before);
  assert.equal(read(root, 'docs/voice/a.md'), 'First.\n');
});
