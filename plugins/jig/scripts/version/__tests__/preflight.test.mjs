// Tests for what stops a release before it starts. Every one of these leaves the files, the
// index and every ref as they were, which `refused` and `asked` check each time.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  add_remote, bumped, commit, engine, fingerprint, git, refused, scratch_repo,
} from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

function repo_with(t, { version = '1.2.3', files = {}, commits, ...config } = {}) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version }, ...files },
    config: { targets: [PACKAGE], ...config },
    commits,
  });
}

// A run that puts a question instead of going on.
function asked(root, ...args) {
  const before = fingerprint(root);
  const { status, out } = engine(root, ...args);
  assert.deepEqual(fingerprint(root), before, 'a question still changed something');
  assert.equal(out.mode, 'confirm', out.message);
  assert.equal(status, 0);
  return out;
}

// Somebody else's work on the same remote: `change` gets a clone of it.
function elsewhere(root, change) {
  const clone = `${root}-elsewhere`;
  git(root, 'clone', '-q', git(root, 'remote', 'get-url', 'origin'), clone);
  git(clone, 'config', 'user.name', 'test');
  git(clone, 'config', 'user.email', 'test@example.com');
  change(clone);
}

// ---------------------------------------------------------------- the branch

test('wrong_branch: a release is made from the branch the config names', (t) => {
  const root = repo_with(t, { preflight: { branch: 'main' } });
  git(root, 'switch', '-q', '-c', 'feature');
  const { status, type, message } = refused(root, 'patch');
  assert.equal(type, 'wrong_branch');
  assert.equal(status, 0);
  assert.match(message, /`main`.*`feature`/);
  git(root, 'switch', '-q', '--detach');
  assert.match(refused(root, 'patch').message, /detached HEAD/);
  git(root, 'switch', '-q', 'main');
  assert.equal(bumped(root, 'patch').new, '1.2.4');
});

test('behind_remote: a commit that is only on the remote stops the bump, and is not fetched', (t) => {
  const root = repo_with(t, { preflight: { upToDate: 'origin/main' } });
  add_remote(root);
  elsewhere(root, (clone) => {
    commit(clone, 'fix: order rows');
    git(clone, 'push', '-q', 'origin', 'main');
  });
  const { status, type, message } = refused(root, 'patch');
  assert.equal(type, 'behind_remote');
  assert.equal(status, 0);
  assert.match(message, /origin\/main/);
  git(root, 'pull', '-q', '--ff-only', 'origin', 'main');
  commit(root, 'fix: trim rows');
  assert.equal(bumped(root, 'patch').new, '1.2.4', 'ahead of the remote is fine');
});

test('config: a branch to be level with has to be on the remote', (t) => {
  const root = repo_with(t, { preflight: { upToDate: 'origin/release' } });
  add_remote(root);
  const { type, message } = refused(root, 'patch');
  assert.equal(type, 'config');
  assert.match(message, /preflight\.upToDate.*release/);
});

// ---------------------------------------------------------------- the version files

test('skew: a repository can choose to stop when its version files disagree', (t) => {
  const root = repo_with(t, {
    files: { 'plugin.json': { version: '1.2.2' } },
    targets: [PACKAGE, { ...PACKAGE, path: 'plugin.json' }],
    skew: 'refuse',
  });
  const { status, type, message } = refused(root, 'patch');
  assert.equal(type, 'skew');
  assert.equal(status, 0);
  assert.match(message, /1\.2\.3 +package\.json/);
  assert.match(message, /1\.2\.2 +plugin\.json/);
  assert.equal(engine(root, '--repair-skew').out.changed_count, 1);
  commit(root, 'fix: bring the plugin level');
  assert.equal(bumped(root, 'patch').new, '1.2.4');
});

test('config: a driver that is not there stops the bump before the first file is written', (t) => {
  const { type, message } = refused(repo_with(t, { driver: 'scripts/gone.sh' }), 'patch');
  assert.equal(type, 'config');
  assert.match(message, /scripts\/gone\.sh/);
});

// ---------------------------------------------------------------- the tag

test('tag_exists: a version that is tagged is out already', (t) => {
  const root = repo_with(t);
  git(root, 'tag', 'v1.2.4');
  const { status, type, message } = refused(root, 'patch');
  assert.equal(type, 'tag_exists');
  assert.equal(status, 0);
  assert.match(message, /v1\.2\.4.*fix: repair search/);
  assert.equal(bumped(root, 'minor').new, '1.3.0');
});

test('a repository that makes no tags does not mind one', (t) => {
  const root = repo_with(t, { marker: { tag: false } });
  git(root, 'tag', 'v1.2.4');
  assert.equal(bumped(root, 'patch').tag, null);
});

test('tag_exists: a tag that only the remote has counts when tags are pushed', (t) => {
  const root = repo_with(t, { publish: { pushTag: true } });
  add_remote(root);
  elsewhere(root, (clone) => git(clone, 'push', '-q', 'origin', 'HEAD:refs/tags/v1.2.4'));
  const { status, type, message } = refused(root, 'patch');
  assert.equal(type, 'tag_exists');
  assert.equal(status, 0);
  assert.match(message, /v1\.2\.4.*origin/);
});

const REMOTE_CHECKS = {
  'tags are pushed': [{ publish: { pushTag: true } }, true],
  'tags stay here': [{}, false],
  'the config says to look': [{ preflight: { remoteTagCheck: true } }, true],
  'the config says not to look': [{ preflight: { remoteTagCheck: false }, publish: { pushTag: true } }, false],
  'there are no tags': [{ marker: { tag: false }, publish: { pushTag: true } }, false],
};

for (const [name, [config, looks]] of Object.entries(REMOTE_CHECKS)) {
  test(`the remote is ${looks ? '' : 'not '}asked for the tag when ${name}`, (t) => {
    const root = repo_with(t, config);
    git(root, 'remote', 'add', 'origin', `${root}-gone.git`);
    if (looks) {
      const { status, type, message } = refused(root, 'patch');
      assert.equal(type, 'network');
      assert.equal(status, 0);
      assert.match(message, /origin/);
    } else {
      assert.equal(bumped(root, 'patch').new, '1.2.4');
    }
  });
}

test('a repository without a remote has nobody to ask', (t) => {
  assert.equal(bumped(repo_with(t, { publish: { pushTag: true } }), 'patch').new, '1.2.4');
});

// ---------------------------------------------------------------- the heading

// Each style's own heading for 1.2.4, then two that only look like it.
const HEADINGS = {
  sections: ['## v1.2.4 — 2026-01-02', '## v1.2.40 — 2026-01-02', '## v1.2.4-rc.1 — 2026-01-02'],
  'keep-a-changelog': ['## [1.2.4] - 2026-01-02', '## [1.2.40] - 2026-01-02', '## [1.2.4-rc.1] - 2026-01-02'],
  flat: ['## 1.2.4', '## 1.2.40', '## 1.2.4-rc.1'],
};

function repo_headed(t, heading, changelog) {
  return repo_with(t, { files: { 'CHANGELOG.md': `# Changelog\n\n${heading}\n\n- Repaired search\n` }, changelog });
}

for (const [style, [taken, ...others]] of Object.entries(HEADINGS)) {
  test(`heading_exists: "${taken}" is a section for 1.2.4 already`, (t) => {
    const { status, type, message } = refused(repo_headed(t, taken, { style }), 'patch');
    assert.equal(type, 'heading_exists');
    assert.equal(status, 0);
    assert.ok(message.includes(`line 3: ${taken}\n`), message);
    assert.match(message, /rename it to `## Unreleased`/);
  });

  for (const other of others) {
    test(`"${other}" is not a section for 1.2.4`, (t) => {
      assert.equal(bumped(repo_headed(t, other, { style }), 'patch').new, '1.2.4');
    });
  }
}

test("heading_exists: what CI looks for can be the config's own pattern", (t) => {
  const changelog = { heading: '## Example {version}, {date}', extract: '^## .*\\b{version}\\b' };
  assert.equal(refused(repo_headed(t, '## Example 1.2.4, in January', changelog), 'patch').type, 'heading_exists');
  assert.equal(bumped(repo_headed(t, '## Example 1.2.40, in January', changelog), 'patch').new, '1.2.4');
});

// ---------------------------------------------------------------- a breaking change

const BREAKING = ['v1.2.3', 'feat!: drop the old flag', 'fix: order rows'];

test('confirm: a breaking change in less than a major is a question, and says which commit it is', (t) => {
  const root = repo_with(t, { commits: BREAKING });
  assert.deepEqual(asked(root, 'minor'), {
    mode: 'confirm',
    reason: 'breaking',
    required: 'major',
    requested: 'minor',
    commits: [{ sha: git(root, 'log', '-1', '--format=%h', 'HEAD~1'), subject: 'feat!: drop the old flag' }],
    old: '1.2.3',
    new: '1.3.0',
  });
});

test('confirm: a commit can say it in its body alone, in a list and in any case', (t) => {
  const root = repo_with(t, { commits: ['v1.2.3', { subject: 'Rename the export', body: 'One name for it.\n\n- Breaking: `read` is `read_all` now.' }] });
  const { required, commits } = asked(root, 'patch');
  assert.equal(required, 'major');
  assert.deepEqual(commits.map(({ subject }) => subject), ['Rename the export']);
});

test('confirm: a commit that range.exclude matches is asked about too', (t) => {
  const commits = ['v1.2.3', { subject: 'chore(plan): drop the old format', body: 'BREAKING CHANGE: older plans no longer load.' }];
  assert.equal(asked(repo_with(t, { commits, range: { exclude: ['^chore\\(plan\\):'] } }), 'minor').required, 'major');
});

test('an exact version is held to the same rule as the bump it comes to', (t) => {
  const root = repo_with(t, { commits: BREAKING });
  const { requested, required, new: version } = asked(root, '1.4.0');
  assert.deepEqual({ requested, required, version }, { requested: 'minor', required: 'major', version: '1.4.0' });
  assert.equal(bumped(root, '2.0.0').new, '2.0.0');
});

test('the question is settled by the bump that fits, or by saying so', (t) => {
  assert.equal(bumped(repo_with(t, { commits: BREAKING }), 'major').new, '2.0.0');
  assert.equal(bumped(repo_with(t, { commits: BREAKING }), 'minor', '--allow-breaking').new, '1.3.0');
});

// Before 1.0.0 the config says what a breaking change needs.
const BEFORE_ONE = [
  [undefined, 'patch', 'minor'],
  [undefined, 'minor', null],
  ['patch', 'patch', null],
  ['major', 'minor', 'major'],
];

for (const [preOneBreaking, bump, required] of BEFORE_ONE) {
  test(`before 1.0.0, with preOneBreaking ${preOneBreaking ?? 'left out'}, a breaking ${bump} ${required ? `needs a ${required}` : 'goes ahead'}`, (t) => {
    const root = repo_with(t, { version: '0.3.0', commits: ['v0.3.0', 'feat!: drop the old flag'], semver: { preOneBreaking } });
    if (required === null) assert.equal(bumped(root, bump).old, '0.3.0');
    else assert.equal(asked(root, bump).required, required);
  });
}

test('a candidate is measured against the last final release', (t) => {
  const semver = { prerelease: { enabled: true } };
  assert.equal(asked(repo_with(t, { commits: BREAKING, semver }), 'minor', '--pre', 'rc').required, 'major');
  const later = repo_with(t, { version: '2.0.0-rc.1', commits: ['v1.2.3', 'v2.0.0-rc.1', 'fix!: drop the other flag'], semver });
  assert.equal(bumped(later, 'pre').new, '2.0.0-rc.2');
});

test('the first release has nothing to break', (t) => {
  assert.equal(bumped(repo_with(t, { version: '0.0.0', commits: ['feat!: start over'] }), 'patch').new, '0.0.1');
});

// ---------------------------------------------------------------- order

test('what is wrong here is said before anybody asks the remote', (t) => {
  const root = repo_with(t, { preflight: { upToDate: 'origin/main' } });
  git(root, 'remote', 'add', 'origin', `${root}-gone.git`);
  git(root, 'tag', 'v1.2.4');
  assert.equal(refused(root, 'patch').type, 'tag_exists');
  assert.equal(refused(root, 'minor').type, 'network');
});
