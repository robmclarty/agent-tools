// Tests for `doctor`: it has nothing to say about a config that fits its repository, and one
// finding, under an id that stays, for each way in which it doesn't.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commit, engine, fingerprint, git, refused, scratch_repo, write } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };
const PLIST = { type: 'regex', path: 'Info.plist', match: '<key>CFBundleShortVersionString</key><string>{semver}</string>' };
const NPM_LOCK = [
  { type: 'json', path: 'package-lock.json', key: 'version' },
  { type: 'json', path: 'package-lock.json', key: ['packages', '', 'version'] },
];
const PROJECT = { type: 'regex', path: 'pyproject.toml', match: 'version = "{semver}"' };
const UV_LOCK = { type: 'regex', path: 'uv.lock', match: 'name = "example"\nversion = "{semver}"' };

// ---------------------------------------------------------------- the files of a repository

const log = (heading) => ({ 'CHANGELOG.md': `# Changelog\n\n${heading}\n\n- Start.\n` });
const npm_lock = (version) => ({ 'package-lock.json': { name: 'example', version, packages: { '': { name: 'example', version }, 'node_modules/other': { version: '9.9.9' } } } });
const python = (version) => ({
  'pyproject.toml': `[project]\nname = "example"\nversion = "${version}"\n`,
  'uv.lock': `version = 1\n\n[[package]]\nname = "other"\nversion = "9.9.9"\nsource = { registry = "https://example.com" }\n\n[[package]]\nname = "example"\nversion = "${version}"\nsource = { virtual = "." }\n`,
});

// A workflow that has awk look for a release's notes, the way ours do.
const notes_by = (variable, line, flags = '') => `on: { push: { tags: ['v[0-9]*'] } }
jobs:
  release:
    steps:
      - run: |
          TAG="\${INPUT_TAG:-$REF_NAME}"
          VERSION="\${TAG#v}"
          # Not this one: $0 ~ "^## Release " ver
          awk -v ${variable} '
            $0 ~ ${line} {found=1; next}
            found && /^## / {exit}
            found
          ' CHANGELOG.md > "$NOTES_FILE"
          gh release create "$TAG" --notes-file "$NOTES_FILE" --verify-tag ${flags}
`;
const BY_TAG = ['tag="$TAG"', '"^## " tag "([ ]|$)"'];
const BY_VERSION = ['ver="$VERSION"', '"^## \\\\[" ver "\\\\]"'];
const BY_BARE_VERSION = ['ver="${TAG#v}"', '"^## " ver "([ ]|$)"'];
const releases = (by, flags) => ({ '.github/workflows/release.yaml': notes_by(...by, flags) });
const publishes = (flags = '') => ({ '.github/workflows/publish.yaml': `# npm publish --tag next\njobs: { npm: { steps: [{ run: npm publish --access public ${flags} }] } }\n` });

function repo_with(t, { version = '1.2.3', files = log('## v1.2.3 — 2026-01-02'), commits = ['v1.2.3', 'fix: quote names'], ...config }) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version }, ...files },
    config: { targets: [PACKAGE], ...config },
    commits,
  });
}

function findings_in(root) {
  const { status, out } = engine(root, 'doctor');
  assert.equal(status, 0);
  assert.equal(out.mode, 'doctor', out.message);
  return out.findings;
}

// ---------------------------------------------------------------- nothing to say

const CANDIDATES = { semver: { prerelease: { enabled: true } } };

const HEALTHY = {
  'a repository without a release': { version: '0.0.0', files: {}, commits: [] },
  'notes that CI finds by the tag': { files: { ...log('## v1.2.3 — 2026-01-02'), ...releases(BY_TAG) } },
  'notes that CI finds by the version': {
    files: { ...log('## [Unreleased]\n\n## [1.2.3] - 2026-01-02'), ...releases(BY_VERSION) }, changelog: { style: 'keep-a-changelog' },
  },
  'notes that CI finds by a version it cuts out on the way': { files: { ...log('## 1.2.3'), ...releases(BY_BARE_VERSION) }, changelog: { style: 'flat' } },
  'a workflow that reads no changelog': { files: { ...log('## v1.2.3 — 2026-01-02'), '.github/workflows/release.yml': 'run: gh release create "$TAG" --notes "See CHANGELOG.md."\n' } },
  'a first release under a heading of its own': { files: log('## v1.2.3 — initial release'), changelog: { initialHeading: '## v{version} — initial release' } },
  'a heading made with the tag': { changelog: { heading: '## {tag} — {date}' } },
  'releases that tags alone show': { commits: [{ subject: 'chore: ship it', tag: 'v1.2.3' }] },
  'a lockfile with a target for each place': { files: { ...log('## v1.2.3 — 2026-01-02'), ...npm_lock('1.2.3') }, targets: [PACKAGE, ...NPM_LOCK] },
  'a Python project with its lockfile': { files: { ...log('## v1.2.3 — 2026-01-02'), ...python('1.2.3') }, targets: [PROJECT, UV_LOCK] },
  'a lockfile whose project is not released from here': { files: { ...log('## v1.2.3 — 2026-01-02'), ...python('0.0.0') } },
  'candidates that CI knows about': {
    ...CANDIDATES, files: { ...log('## v1.2.3 — 2026-01-02'), ...releases(BY_TAG, '--prerelease --latest=false'), ...publishes('--tag next') },
  },
  'workflows that know no candidates, where there are none': { files: { ...log('## v1.2.3 — 2026-01-02'), ...releases(BY_TAG), ...publishes() } },
};

for (const [name, config] of Object.entries(HEALTHY)) {
  test(`doctor finds nothing wrong with ${name}`, (t) => {
    assert.deepEqual(findings_in(repo_with(t, config)), []);
  });
}

// ---------------------------------------------------------------- one finding for each

const with_log = (files) => ({ ...log('## v1.2.3 — 2026-01-02'), ...files });

const FINDINGS = {
  'a version file that is not there': [
    { targets: [PACKAGE, { ...PACKAGE, path: 'gone.json' }] }, 'error', 'target-unreadable', /gone\.json/,
  ],
  'a version file without the line for it': [
    { targets: [PACKAGE, { type: 'regex', path: 'main.py', match: 'VERSION = "{semver}"' }], files: with_log({ 'main.py': 'VERSION = "dev"\n' }) },
    'error', 'target-unreadable', /main\.py/,
  ],
  'a first version that is none': [{ version: 'dev' }, 'error', 'target-unreadable', /package\.json holds dev/],
  'a version file that lags behind': [
    { targets: [PACKAGE, { ...PACKAGE, path: 'plugin.json' }], files: with_log({ 'plugin.json': { version: '1.1.0' } }) },
    'warning', 'targets-disagree', /plugin\.json at 1\.1\.0/,
  ],
  'one that lags behind where that stops a release': [
    { skew: 'refuse', targets: [PACKAGE, { ...PACKAGE, path: 'plugin.json' }], files: with_log({ 'plugin.json': { version: '1.1.0' } }) },
    'error', 'targets-disagree', /--repair-skew/,
  ],
  "npm's lockfile with one target for its two places": [
    { targets: [PACKAGE, NPM_LOCK[0]], files: with_log(npm_lock('1.2.3')) }, 'warning', 'lockfile-out-of-step', /\["packages","","version"\]/,
  ],
  "uv's lockfile without a target": [
    { targets: [PROJECT], files: with_log(python('1.2.3')) }, 'warning', 'lockfile-out-of-step', /uv\.lock.*name = \\"example\\"\\nversion = \\"\{semver\}\\"/,
  ],
  'a file that git ignores': [
    { files: with_log({ '.gitignore': 'CHANGELOG.md\n' }) }, 'error', 'file-ignored', /CHANGELOG\.md/,
  ],
  'a driver that is not there': [{ driver: 'scripts/gone.sh' }, 'error', 'driver-missing', /scripts\/gone\.sh/],
  'a voice that is not there': [{ changelog: { voice: 'docs/voice' } }, 'error', 'voice-missing', /docs\/voice/],
  'releases headed another way': [{ files: log('## [1.2.3] - 2026-01-02') }, 'warning', 'heading-mismatch', /## \[1\.2\.3\] - 2026-01-02.*## v\{version\} — \{date\}/],
  'notes that CI would not find': [
    { files: with_log(releases(BY_VERSION)) }, 'error', 'anchor-mismatch', /release\.yaml.*\^## \\\[\{version\}\\\].*## v1\.2\.3 — /,
  ],
  "notes that the config's own pattern misses": [
    { changelog: { extract: '^## \\[{version}\\]' } }, 'error', 'anchor-mismatch', /changelog\.extract/,
  ],
  'releases that nothing marks': [{ commits: ['Release 1.2.3'] }, 'warning', 'previous-release-not-found', /section for 1\.2\.3.*no release.*whole history/],
  'a newer release than the markers find': [
    { commits: ['v1.2.2', 'Release 1.2.3'] }, 'warning', 'previous-release-not-found', /none after 1\.2\.2/,
  ],
  'a tag that the config does not know': [
    { files: {}, commits: [{ subject: 'chore: ship it', tag: 'release-1.2.3' }] }, 'warning', 'previous-release-not-found', /tag release-1\.2\.3/,
  ],
  'candidates that npm would take for a release': [{ ...CANDIDATES, files: with_log(publishes()) }, 'error', 'prerelease-publish', /publish\.yaml/],
  'candidates that GitHub would take for a release': [{ ...CANDIDATES, files: with_log(releases(BY_TAG)) }, 'error', 'prerelease-release', /release\.yaml/],
  'candidates in a file that takes three numbers': [
    { ...CANDIDATES, targets: [PLIST], files: with_log({ 'Info.plist': `<dict>\n${PLIST.match.replace('{semver}', '1.2.3')}\n</dict>\n` }) },
    'warning', 'prerelease-version', /Info\.plist/,
  ],
  'candidates in a lockfile that spells them its own way': [
    { ...CANDIDATES, targets: [PROJECT, UV_LOCK], files: with_log(python('1.2.3')) }, 'warning', 'prerelease-version', /1\.2\.0rc1/,
  ],
  'a key with a slip in it': [{ publish: { pushTags: true } }, 'warning', 'unknown-key', /`publish\.pushTags`/],
};

for (const [name, [config, severity, id, says]] of Object.entries(FINDINGS)) {
  test(`${id}: ${name}`, (t) => {
    const findings = findings_in(repo_with(t, config));
    assert.deepEqual(findings.map((each) => [each.severity, each.id]), [[severity, id]], JSON.stringify(findings));
    assert.match(findings[0].message, says);
  });
}

// What this branch has of the release 1.2.3, whose commit and tag are on another one.
const ELSEWHERE = {
  'whose notes are here': { commits: ['v1.2.2', 'docs: bring the notes of 1.2.3 over'] },
  'of which nothing is here': { version: '0.0.0', files: {}, commits: [] },
};

for (const [name, config] of Object.entries(ELSEWHERE)) {
  test(`previous-release-not-found: a release on another branch, ${name}, is found once its tag is merged`, (t) => {
    const root = repo_with(t, config);
    git(root, 'switch', '-q', '-c', 'other');
    commit(root, 'v1.2.3', { tag: 'v1.2.3' });
    git(root, 'switch', '-q', 'main');
    const findings = findings_in(root);
    assert.deepEqual(findings.map(({ id }) => id), ['previous-release-not-found'], JSON.stringify(findings));
    assert.match(findings[0].message, /tag v1\.2\.3 is on a commit that this branch doesn't have.*Merge the tag.*every commit behind it/);
    assert.doesNotMatch(findings[0].message, /`tagName`/, 'no setting would help');

    git(root, 'merge', '-q', '--ff-only', 'v1.2.3');
    assert.deepEqual(findings_in(root), []);
  });
}

// This branch lacks the commit of these tags too, and a merge would bring what nobody wants.
const NOT_TO_MERGE = {
  'a release that was amended after its tag': [
    { marker: { tagAuthoritative: true }, commits: [{ subject: 'v1.2.2', tag: 'v1.2.2' }, { subject: 'v1.2.3', tag: 'v1.2.3' }] },
    (root) => git(root, 'commit', '-q', '--amend', '--allow-empty', '--no-edit'),
  ],
  'a tag that the config does not know': [
    { files: {}, commits: [{ subject: 'chore: ship it', tag: 'release-1.2.3' }] },
    (root) => {
      git(root, 'switch', '-q', '-c', 'older', 'HEAD~1');
      commit(root, 'chore: ship it', { tag: 'release-1.1.9' });
      git(root, 'switch', '-q', 'main');
    },
  ],
  'a tag from before a fresh start': [
    { commits: [{ subject: 'v1.2.3', tag: 'v1.2.3' }] },
    (root) => {
      git(root, 'checkout', '-q', '--orphan', 'fresh');
      commit(root, 'feat: start afresh');
    },
  ],
};

for (const [name, [config, change]] of Object.entries(NOT_TO_MERGE)) {
  test(`previous-release-not-found: nobody is told to merge ${name}`, (t) => {
    const root = repo_with(t, config);
    change(root);
    const findings = findings_in(root);
    assert.deepEqual(findings.map(({ id }) => id), ['previous-release-not-found'], JSON.stringify(findings));
    assert.match(findings[0].message, /`commit`, `legacy` and `tagName` say what a release looks like/);
    assert.doesNotMatch(findings[0].message, /merge/i);
  });
}

test('everything that is wrong is found at once', (t) => {
  const root = repo_with(t, {
    ...CANDIDATES,
    targets: [PACKAGE, { ...PACKAGE, path: 'gone.json' }],
    files: { ...log('## [1.2.3] - 2026-01-02'), ...npm_lock('1.0.0'), ...releases(BY_VERSION), ...publishes() },
    commits: ['Release 1.2.3'],
  });
  assert.deepEqual(findings_in(root).map(({ id }) => id), [
    'target-unreadable', 'lockfile-out-of-step', 'lockfile-out-of-step', 'heading-mismatch', 'anchor-mismatch',
    'previous-release-not-found', 'prerelease-publish', 'prerelease-release',
  ]);
});

// ---------------------------------------------------------------- what it leaves alone

test('doctor changes nothing, minds no change of yours and asks no remote', (t) => {
  const root = repo_with(t, { publish: { pushTag: true }, preflight: { upToDate: 'origin/main' } });
  git(root, 'remote', 'add', 'origin', `${root}-gone.git`);
  write(root, { 'notes.txt': 'later\n' });
  const before = fingerprint(root);
  assert.deepEqual(findings_in(root), []);
  assert.deepEqual(fingerprint(root), before);
});

test('config: without a config there is nothing to check', (t) => {
  const { type, message } = refused(scratch_repo(t, { files: { 'package.json': { version: '1.2.3' } } }), 'doctor');
  assert.equal(type, 'config');
  assert.match(message, /init/);
});
