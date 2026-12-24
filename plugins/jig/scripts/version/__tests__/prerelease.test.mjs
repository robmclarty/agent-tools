// Tests for a release candidate's whole life: the first one, the next, and the release they
// were for. Each is planned and finished here, so what one leaves in the history and in the
// changelog is what the next one finds.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commit, engine, fill_section, git, read, refused, release, scratch_repo, sha } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };
const STARTED = '## v1.1.0 — 2026-01-01\n\n- Start.\n';

function repo_at(t, { version = '1.1.0', changelog = STARTED, commits = ['feat: add export'], ...config } = {}) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version }, 'CHANGELOG.md': `# Changelog\n\n${changelog}` },
    config: { targets: [PACKAGE], semver: { prerelease: { enabled: true } }, ...config },
    commits: [`v${version}`, ...commits],
  });
}

// One release, planned and finished. Returns its plan.
function cut(root, line, body = '- Words.') {
  const { out } = engine(root, ...line.split(' '));
  assert.equal(out.mode, 'planned', out.message);
  fill_section(root, out, body);
  const { mode, message } = release(root, 'finish').out;
  assert.equal(mode, 'finished', message);
  return out;
}

const facts = ({ new: version, tag, kind, since, commits }) => ({ version, tag, kind, since, commits: commits.map(({ subject }) => subject) });
const headings = (root) => read(root, 'CHANGELOG.md').split('\n').filter((line) => line.startsWith('## ')).map((line) => line.split(' — ')[0]);

// The two ways a repository shows its releases.
const MARKERS = {
  tags: { marker: { tagAuthoritative: true } },
  'subjects alone': { marker: { commit: 'chore: release {version}', legacy: ['v{version}'], tag: false } },
};

for (const [name, config] of Object.entries(MARKERS)) {
  test(`from 1.1.0 through two candidates to 1.2.0, by ${name}`, (t) => {
    const root = repo_at(t, config);
    const tagged = (tag) => (config.marker.tag === false ? null : tag);
    const last_final = sha(root, 'HEAD~1');

    assert.deepEqual(facts(cut(root, 'minor --pre rc')), {
      version: '1.2.0-rc.1', tag: tagged('v1.2.0-rc.1'), kind: 'prerelease', since: last_final, commits: ['feat: add export'],
    });
    const first = sha(root);
    commit(root, 'fix: quote names');
    assert.deepEqual(facts(cut(root, 'pre')), {
      version: '1.2.0-rc.2', tag: tagged('v1.2.0-rc.2'), kind: 'prerelease', since: first, commits: ['fix: quote names'],
    });
    commit(root, 'docs: explain export');
    assert.deepEqual(facts(cut(root, 'release')), {
      version: '1.2.0', tag: tagged('v1.2.0'), kind: 'release', since: last_final,
      commits: ['docs: explain export', 'fix: quote names', 'feat: add export'],
    });
    assert.deepEqual(headings(root), ['## v1.2.0', '## v1.2.0-rc.2', '## v1.2.0-rc.1', '## v1.1.0']);

    const released = sha(root);
    commit(root, 'fix: order rows');
    assert.deepEqual(facts(cut(root, 'patch')), {
      version: '1.2.1', tag: tagged('v1.2.1'), kind: 'release', since: released, commits: ['fix: order rows'],
    });
  });
}

test('an Unreleased section waits for the release, and candidates go below it', (t) => {
  const root = repo_at(t, { changelog: `## Unreleased\n\n- Export.\n\n${STARTED}` });
  const { changelog } = cut(root, 'minor --pre rc', '- Export, to try out.');
  assert.equal(changelog.action, 'insert');
  assert.deepEqual(headings(root), ['## Unreleased', '## v1.2.0-rc.1', '## v1.1.0']);
  commit(root, 'fix: quote names');
  assert.equal(cut(root, 'release', '').changelog.action, 'promote');
  assert.deepEqual(headings(root), ['## v1.2.0', '## v1.2.0-rc.1', '## v1.1.0']);
  assert.match(read(root, 'CHANGELOG.md'), /## v1\.2\.0 — \S+\n\n- Export\.\n[^]*## v1\.2\.0-rc\.1 — \S+\n\n- Export, to try out\.\n/);
});

test('a candidate moves on to a later name and never back', (t) => {
  const root = repo_at(t);
  assert.equal(cut(root, 'minor --pre beta').new, '1.2.0-beta.1');
  const beta = sha(root);
  commit(root, 'fix: quote names');
  const { new: version, since } = cut(root, 'pre rc');
  assert.deepEqual({ version, since }, { version: '1.2.0-rc.1', since: beta });
  commit(root, 'fix: order rows');
  for (const line of ['pre alpha', 'pre beta']) {
    const { type, message } = refused(root, ...line.split(' '));
    assert.equal(type, 'usage');
    assert.match(message, /doesn't come after 1\.2\.0-rc\.1/);
  }
  assert.deepEqual(git(root, 'tag', '-l').split('\n'), ['v1.2.0-beta.1', 'v1.2.0-rc.1']);
});

// What the skill offers when a version is too small for a commit that breaks something.
const TOO_SMALL = {
  '0.3.0': { required: 'minor', pre: ['minor --pre rc', '0.4.0-rc.1'], release: ['0.4.0', '0.4.0'] },
  '1.2.0': { required: 'major', pre: ['major --pre rc', '2.0.0-rc.1'], release: ['2.0.0', '2.0.0'] },
};

for (const [version, { required, ...offers }] of Object.entries(TOO_SMALL)) {
  test(`a commit that breaks something moves the candidates after ${version} on to the next ${required}`, (t) => {
    const root = repo_at(t, { version, changelog: `## v${version} — 2026-01-01\n\n- Start.\n` });
    cut(root, 'patch --pre rc');
    commit(root, 'feat!: drop the old flag');
    for (const [line, [offer, leads_to]] of Object.entries(offers)) {
      const { mode, required: needs } = engine(root, line).out;
      assert.deepEqual({ mode, needs }, { mode: 'confirm', needs: required });
      const { out } = engine(root, ...offer.split(' '), '--dry-run');
      assert.deepEqual([out.mode, out.new], ['dry-run', leads_to], out.message);
    }
    // From a candidate the engine takes no bump alone, so that's no answer to `release`.
    assert.equal(refused(root, required).type, 'usage');
  });
}

test('nothing new since the last candidate is no reason to hold back the release', (t) => {
  const root = repo_at(t);
  cut(root, 'minor --pre rc');
  assert.equal(refused(root, 'pre').type, 'nothing_to_release');
  assert.equal(cut(root, 'release').new, '1.2.0');
});
