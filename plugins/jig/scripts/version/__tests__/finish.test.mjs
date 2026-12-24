// Tests for the second half of a release: `finish` commits and tags exactly what the plan
// wrote, or says what is in the way, and a red check or `abort` puts every file back.

import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  commit, engine, fill_section, fingerprint, git, read, refused, release, scratch_repo, sha, start_over, write,
} from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };
const OLD = '## v1.2.3 — 2026-01-01\n\n- Start.\n';
const FILES = { 'package.json': { name: 'example', version: '1.2.3' }, 'CHANGELOG.md': `# Changelog\n\n${OLD}` };

function repo_with(t, { files = {}, ...config } = {}) {
  return scratch_repo(t, { files: { ...FILES, ...files }, config: { targets: [PACKAGE], ...config } });
}

function plan(root, ...args) {
  const { out } = engine(root, ...args);
  assert.equal(out.mode, 'planned', out.message);
  return out;
}

// A release as far as `finish`: planned, and its section written.
function ready(root, ...args) {
  const planned = plan(root, ...args);
  fill_section(root, planned, '### Fixed\n\n- Search finds the last row.');
  return planned;
}

// Run `finish` or `abort`, which exit 0 whatever they have to say.
function call(root, verb) {
  const { status, out } = release(root, verb);
  assert.equal(status, 0, out.message);
  return out;
}

const committed_files = (root) => git(root, 'show', '--format=', '--name-only', 'HEAD').split('\n');

// ---------------------------------------------------------------- finish

test('finish commits and tags the release, and hands over the notes as CI will find them', (t) => {
  const root = repo_with(t, { publish: { pushTag: true, followUps: ['Approve {tag}.', 'Tell them about {version}.'] } });
  const before = sha(root);
  ready(root, 'patch');
  assert.deepEqual(call(root, 'finish'), {
    mode: 'finished',
    sha: sha(root),
    tag: 'v1.2.4',
    section: '### Fixed\n\n- Search finds the last row.',
    push: { branch: false, tag: true, confirm: false, follow_ups: ['Approve v1.2.4.', 'Tell them about 1.2.4.'] },
  });
  assert.equal(git(root, 'log', '-1', '--format=%B'), 'v1.2.4');
  assert.equal(sha(root, 'HEAD~1'), before);
  assert.deepEqual(committed_files(root), ['CHANGELOG.md', 'package.json']);
  assert.equal(git(root, 'cat-file', '-t', 'v1.2.4'), 'tag');
  assert.equal(git(root, 'tag', '-l', '--format=%(contents)', 'v1.2.4').trim(), 'v1.2.4');
  assert.equal(sha(root, 'v1.2.4'), sha(root));
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('the subject and the tag are the ones the config names', (t) => {
  const root = repo_with(t, { marker: { commit: 'chore(release): {version}', tagName: 'example@{version}' } });
  ready(root, 'patch');
  assert.equal(call(root, 'finish').tag, 'example@1.2.4');
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'chore(release): 1.2.4');
  assert.equal(sha(root, 'example@1.2.4'), sha(root));
});

test('a repository without tags gets none, and none is left to push', (t) => {
  const root = repo_with(t, { marker: { tag: false }, publish: { pushTag: true, pushBranch: true } });
  ready(root, 'patch');
  const { tag, push } = call(root, 'finish');
  assert.equal(tag, null);
  assert.deepEqual([push.branch, push.tag], [true, false]);
  assert.equal(git(root, 'tag', '-l'), '');
});

test('a file the config lets a release edit goes into the commit when it was edited', (t) => {
  const root = repo_with(t, { files: { 'docs/plan.md': 'Next.\n', 'docs/other.md': 'Other.\n' }, extraFiles: ['docs/plan.md', 'docs/other.md'] });
  ready(root, 'patch');
  write(root, { 'docs/plan.md': 'Next. Search is done.\n' });
  assert.equal(call(root, 'finish').mode, 'finished');
  assert.deepEqual(committed_files(root), ['CHANGELOG.md', 'docs/plan.md', 'package.json']);
});

test('a path in the config can start with a dot', (t) => {
  const root = repo_with(t, {
    files: { 'docs/plan.md': 'Next.\n' },
    targets: [{ ...PACKAGE, path: './package.json' }],
    changelog: { path: './CHANGELOG.md' },
    extraFiles: ['./docs/plan.md'],
  });
  ready(root, 'patch');
  write(root, { 'docs/plan.md': 'Done.\n' });
  assert.equal(call(root, 'finish').mode, 'finished');
  assert.deepEqual(committed_files(root), ['CHANGELOG.md', 'docs/plan.md', 'package.json']);
});

test('a version file that held the new version already has nothing to commit', (t) => {
  const root = repo_with(t, { files: { VERSION: '1.2.4\n' }, targets: [PACKAGE, { type: 'regex', path: 'VERSION', match: '{semver}' }] });
  ready(root, 'patch');
  assert.equal(call(root, 'finish').mode, 'finished');
  assert.deepEqual(committed_files(root), ['CHANGELOG.md', 'package.json']);
});

test('finish can be asked twice, and answers from the commit', (t) => {
  const root = repo_with(t);
  ready(root, 'patch');
  const first = call(root, 'finish');
  write(root, { 'CHANGELOG.md': '# Changelog\n' });
  assert.deepEqual(unchanged(root, 'finish'), first);
});

test('a run that was cut off after the commit is finished by the next one', (t) => {
  const root = repo_with(t);
  ready(root, 'patch');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'v1.2.4');
  assert.equal(call(root, 'finish').sha, sha(root));
  assert.equal(sha(root, 'v1.2.4'), sha(root));
});

test('a worktree has a release of its own', (t) => {
  const root = repo_with(t);
  const tree = `${root}-tree`;
  git(root, 'worktree', 'add', '-q', '-b', 'side', tree);
  ready(tree, 'patch');
  assert.equal(call(root, 'finish').error_type, 'no_plan');
  assert.equal(call(tree, 'finish').mode, 'finished');
  assert.equal(git(tree, 'log', '-1', '--format=%s'), 'v1.2.4');
});

// ---------------------------------------------------------------- what is in the way

// A call that has to leave everything as it was.
function unchanged(root, verb) {
  const before = fingerprint(root);
  const out = call(root, verb);
  assert.deepEqual(fingerprint(root), before);
  return out;
}

test('no_plan: there is nothing to finish or undo before a plan', (t) => {
  const root = repo_with(t);
  assert.equal(unchanged(root, 'finish').error_type, 'no_plan');
  assert.equal(unchanged(root, 'abort').error_type, 'no_plan');
});

test('no_plan: a release that lost a file is not committed, and abort puts the rest back', (t) => {
  const root = repo_with(t);
  const before = fingerprint(root);
  ready(root, 'patch');
  git(root, 'restore', 'package.json');
  const { error_type, message } = unchanged(root, 'finish');
  assert.equal(error_type, 'no_plan');
  assert.match(message, /package\.json/);
  assert.doesNotMatch(message, /CHANGELOG/);
  assert.deepEqual(call(root, 'abort').restored, ['CHANGELOG.md']);
  assert.deepEqual(fingerprint(root), before);
});

test('dirty_tree: a change that is not part of the release keeps it from being committed', (t) => {
  const root = repo_with(t, { files: { 'src/index.js': '' } });
  ready(root, 'patch');
  write(root, { 'src/index.js': 'work();\n', 'draft.md': 'Later.\n' });
  const { error_type, message } = unchanged(root, 'finish');
  assert.equal(error_type, 'dirty_tree');
  assert.match(message, /draft\.md/);
  assert.match(message, /src\/index\.js/);
  assert.doesNotMatch(message, /package\.json/);
});

test('head_moved: a commit since the plan stops finish, and abort still works', (t) => {
  const root = repo_with(t);
  ready(root, 'patch');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'fix: order rows');
  assert.equal(unchanged(root, 'finish').error_type, 'head_moved');
  assert.deepEqual(call(root, 'abort').restored, ['CHANGELOG.md', 'package.json']);
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('head_moved: a release is finished on the branch it was planned on', (t) => {
  const root = repo_with(t);
  ready(root, 'patch');
  git(root, 'switch', '-q', '-c', 'other');
  const { error_type, message } = unchanged(root, 'finish');
  assert.equal(error_type, 'head_moved');
  assert.match(message, /`main`.*`other`/);
  git(root, 'switch', '-q', 'main');
  assert.equal(call(root, 'finish').mode, 'finished');
});

test('tag_exists: a tag made since the plan is not moved, and finish ends well once it is gone', (t) => {
  const root = repo_with(t);
  ready(root, 'patch');
  git(root, 'tag', 'v1.2.4');
  const taken = sha(root);
  assert.equal(call(root, 'finish').error_type, 'tag_exists');
  assert.equal(sha(root, 'v1.2.4'), taken);
  git(root, 'tag', '-d', 'v1.2.4');
  assert.equal(call(root, 'finish').mode, 'finished');
  assert.equal(sha(root, 'v1.2.4'), sha(root));
});

// The tag is made while `finish` waits to be called, or while it checks.
for (const [when, verify] of [['before finish', null], ['while the check runs', 'git tag v1.2.4']]) {
  test(`tag_exists: a tag made ${when} is seen ahead of the commit, and abort puts every file back`, (t) => {
    const root = repo_with(t, { verify });
    const before = fingerprint(root);
    ready(root, 'patch');
    if (verify === null) git(root, 'tag', 'v1.2.4');
    const { error_type, message } = call(root, 'finish');
    assert.equal(error_type, 'tag_exists', message);
    assert.match(message, /Nothing is committed/);
    assert.equal(call(root, 'abort').mode, 'aborted');
    git(root, 'tag', '-d', 'v1.2.4');
    assert.deepEqual(fingerprint(root), before);
  });
}

const heading = ({ changelog }) => changelog.heading;
const PROBLEMS = {
  'the marker is still there': [() => {}, /marker/],
  'there is no text': [(root, planned) => fill_section(root, planned, ''), /no text/],
  'there is a subheading and nothing under it': [(root, planned) => fill_section(root, planned, '### Fixed'), /no text/],
  'the heading was changed': [(root, planned) => {
    fill_section(root, planned, '- Search.');
    write(root, { 'CHANGELOG.md': read(root, 'CHANGELOG.md').replace(heading(planned), '## The next one') });
  }, /heading is gone/],
  'the heading is there twice': [(root, planned) => fill_section(root, planned, `- Search.\n\n${heading(planned)}\n\n- Search.`), /lines 3 and 7/],
};

for (const [name, [edit, reason]] of Object.entries(PROBLEMS)) {
  test(`invalid_changelog: finish waits when ${name}`, (t) => {
    const root = repo_with(t);
    edit(root, plan(root, 'patch'));
    const { mode, problems } = unchanged(root, 'finish');
    assert.equal(mode, 'invalid_changelog');
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], reason);
  });
}

test('invalid_changelog is mended by an edit and another finish', (t) => {
  const root = repo_with(t);
  const planned = plan(root, 'patch');
  assert.equal(call(root, 'finish').mode, 'invalid_changelog');
  fill_section(root, planned, '- The engine leaves `<!-- version:draft -->` where text is missing.');
  assert.equal(call(root, 'finish').mode, 'finished');
});

// ---------------------------------------------------------------- the check

const CHECK = '#!/bin/sh\necho "checking"\ngrep -q "Search finds" CHANGELOG.md || { echo "line 5: a spelling mistake" >&2; exit 3; }\n';

test('a green check lets the release through', (t) => {
  const root = repo_with(t, { files: { 'check.sh': CHECK }, verify: './check.sh' });
  ready(root, 'patch');
  assert.equal(call(root, 'finish').mode, 'finished');
});

test('verify_failed: a red check puts every file back and says what it said', (t) => {
  const root = repo_with(t, { files: { 'check.sh': CHECK }, verify: './check.sh --all' });
  const before = fingerprint(root);
  fill_section(root, plan(root, 'patch'), '- Serch.');
  assert.deepEqual(call(root, 'finish'), {
    mode: 'verify_failed', command: './check.sh --all', exit: 3, tail: 'checking\nline 5: a spelling mistake',
  });
  assert.deepEqual(fingerprint(root), before);
  assert.equal(call(root, 'finish').error_type, 'no_plan');
});

test('a check that says a lot ends in what it said last', (t) => {
  const root = repo_with(t, { verify: 'i=0; while [ $i -lt 20000 ]; do echo "line $i of a very long story"; i=$((i+1)); done; exit 1' });
  ready(root, 'patch');
  const { mode, tail } = call(root, 'finish');
  assert.equal(mode, 'verify_failed');
  assert.match(tail, /line 19999 of a very long story$/);
  assert.ok(tail.length <= 4000);
});

// A check can take minutes in a repository that others work in too. These checks do what somebody
// else might do in that time.
const MEANWHILE = {
  'another file is staged': ['echo work > other.txt && git add other.txt', 'dirty_tree', /other\.txt is staged/],
  "one of the release's own files is changed": ['echo >> package.json', 'dirty_tree', /package\.json has changed/],
  'somebody commits': ['git commit -q --allow-empty -m "fix: order rows"', 'head_moved', /fix: order rows/],
  'somebody commits, and the check is red': ['git commit -q --allow-empty -m "fix: order rows"; false', 'head_moved', /fix: order rows/],
  'another branch is checked out': ['git switch -q -c other', 'head_moved', /`main`.*`other`/],
};

for (const [name, [verify, type, reason]] of Object.entries(MEANWHILE)) {
  test(`${type}: nothing is released when ${name} while the check runs`, (t) => {
    const root = repo_with(t, { verify });
    ready(root, 'patch');
    const { error_type, message } = call(root, 'finish');
    assert.equal(error_type, type, message);
    assert.match(message, reason);
    assert.doesNotMatch(git(root, 'log', '--format=%s'), /v1\.2\.4/);
    assert.equal(git(root, 'tag', '-l'), '');
    assert.match(read(root, 'package.json'), /1\.2\.4/, 'the release still waits');
  });
}

test('a release that is committed while the check runs is finished, and not committed again', (t) => {
  const root = repo_with(t, { verify: 'git add -A && git commit -q -m v1.2.4' });
  const before = sha(root);
  ready(root, 'patch');
  assert.equal(call(root, 'finish').sha, sha(root));
  assert.equal(sha(root, 'HEAD~1'), before);
  assert.equal(sha(root, 'v1.2.4'), sha(root));
});

test('a check that writes into the changelog is heard once, and the next finish goes through', (t) => {
  const root = repo_with(t, { verify: 'grep -q "^Checked" CHANGELOG.md || echo "Checked." >> CHANGELOG.md' });
  ready(root, 'patch');
  assert.match(call(root, 'finish').message, /CHANGELOG\.md has changed/);
  assert.equal(call(root, 'finish').mode, 'finished');
  assert.match(git(root, 'show', 'HEAD:CHANGELOG.md'), /^Checked\.$/m);
});

test('a file that the check leaves behind stays out of the release', (t) => {
  const root = repo_with(t, { verify: 'echo fine > report.txt' });
  ready(root, 'patch');
  assert.equal(call(root, 'finish').mode, 'finished');
  assert.deepEqual(committed_files(root), ['CHANGELOG.md', 'package.json']);
  assert.equal(git(root, 'status', '--porcelain'), '?? report.txt');
});

// ---------------------------------------------------------------- the commit

test('commit_failed: a hook that turns the commit down is heard once, and finish can run again', (t) => {
  const root = repo_with(t);
  const before = sha(root);
  ready(root, 'patch');
  write(root, { '.git/hooks/pre-commit': '#!/bin/sh\necho "no releases on a Friday" >&2\necho run >> .git/hook-runs\nexit 1\n' });
  const { mode, output } = call(root, 'finish');
  assert.equal(mode, 'commit_failed');
  assert.match(output, /no releases on a Friday/);
  assert.equal(read(root, '.git/hook-runs'), 'run\n');
  assert.equal(sha(root), before);
  assert.equal(git(root, 'tag', '-l'), '');
  assert.deepEqual(git(root, 'diff', '--cached', '--name-only').split('\n'), ['CHANGELOG.md', 'package.json']);
  rmSync(join(root, '.git/hooks/pre-commit'));
  assert.equal(call(root, 'finish').mode, 'finished');
});

// What can still go wrong with the tag once the commit is made, and how it's put right.
const LATE = {
  tag_exists: [
    (root) => write(root, { '.git/hooks/post-commit': '#!/bin/sh\ngit tag v1.2.4 HEAD~1\n' }),
    (root) => git(root, 'tag', '-d', 'v1.2.4'),
  ],
  runtime: [
    (root) => {
      git(root, 'config', 'tag.gpgSign', 'true');
      git(root, 'config', 'gpg.program', 'false');
    },
    (root) => git(root, 'config', 'tag.gpgSign', 'false'),
  ],
};

for (const [type, [spoil, put_right]] of Object.entries(LATE)) {
  test(`${type}: a release that only lacks its tag stays committed, and abort says so`, (t) => {
    const root = repo_with(t);
    ready(root, 'patch');
    spoil(root);
    const { error_type, message } = call(root, 'finish');
    assert.equal(error_type, type, message);
    assert.match(message, /is committed as [\s\S]*, `finish` makes it\.$/);
    const released = sha(root);
    const left = unchanged(root, 'abort');
    assert.equal(left.error_type, 'no_plan');
    assert.ok(left.message.includes(`1.2.4 is committed as ${released.slice(0, 9)}`), left.message);
    put_right(root);
    assert.equal(call(root, 'finish').sha, released);
    assert.equal(sha(root, 'v1.2.4'), released);
  });
}

// ---------------------------------------------------------------- abort

// How far each release got before it was called off.
const STAGES = {
  'planned': (root) => plan(root, 'patch'),
  'written': (root) => ready(root, 'patch'),
  'planned with a changelog of its own making': [{ changelog: { path: 'docs/history/CHANGELOG.md' } }, (root) => ready(root, 'patch')],
  'planned on an Unreleased section': [{ files: { 'CHANGELOG.md': `# Changelog\n\n## Unreleased\n\n- Search.\n\n${OLD}` } }, (root) => plan(root, 'patch')],
  'staged': (root) => {
    ready(root, 'patch');
    git(root, 'add', '-A');
  },
  'turned down by a hook': (root) => {
    ready(root, 'patch');
    write(root, { '.git/hooks/pre-commit': '#!/bin/sh\nexit 1\n' });
    assert.equal(call(root, 'finish').mode, 'commit_failed');
  },
  'written, with another file edited': [{ files: { 'docs/plan.md': 'Next.\n' }, extraFiles: ['docs/plan.md', 'docs/new.md'] }, (root) => {
    ready(root, 'patch');
    write(root, { 'docs/plan.md': 'Done.\n', 'docs/new.md': 'New.\n' });
  }],
  'planned by a driver': [{
    files: { 'version file': '1.2.3\n', 'driver.sh': '#!/bin/sh\necho "$1" > "version file"\necho "$1" > made.txt\necho "./version file"\necho made.txt\n' },
    driver: './driver.sh',
  }, (root) => plan(root, 'patch')],
};

for (const [name, stage] of Object.entries(STAGES)) {
  const [config, go] = Array.isArray(stage) ? stage : [{}, stage];
  test(`abort puts every file back when the release is ${name}`, (t) => {
    const root = repo_with(t, config);
    const before = fingerprint(root);
    go(root);
    const { mode, restored, ...release_of } = call(root, 'abort');
    assert.equal(mode, 'aborted');
    assert.deepEqual(release_of, { old: '1.2.3', new: '1.2.4' });
    assert.ok(restored.includes('package.json'));
    assert.deepEqual(fingerprint(root), before);
  });
}

test('abort leaves work alone that is not part of the release', (t) => {
  const root = repo_with(t);
  ready(root, 'patch');
  write(root, { 'draft.md': 'Later.\n' });
  call(root, 'abort');
  assert.equal(git(root, 'status', '--porcelain'), '?? draft.md');
});

test('abort does not undo a release that is committed', (t) => {
  const root = repo_with(t);
  ready(root, 'patch');
  call(root, 'finish');
  const { error_type, message } = unchanged(root, 'abort');
  assert.equal(error_type, 'no_plan');
  assert.match(message, /1\.2\.4 is committed/);
});

test('abort knows a release that was committed by hand, with nothing recorded of it', (t) => {
  const root = repo_with(t);
  ready(root, 'patch');
  git(root, 'commit', '-q', '-a', '-m', 'v1.2.4');
  assert.match(unchanged(root, 'abort').message, /1\.2\.4 is committed/);
  assert.equal(call(root, 'finish').mode, 'finished');
});

test('abort names the commit that took the release in, and works again once that is undone', (t) => {
  const root = repo_with(t);
  const before = fingerprint(root);
  ready(root, 'patch');
  git(root, 'commit', '-q', '-m', 'wip', 'package.json');
  const taken = sha(root);
  git(root, 'commit', '-q', '--allow-empty', '-m', 'fix: order rows');
  const { error_type, message } = unchanged(root, 'abort');
  assert.equal(error_type, 'no_plan');
  assert.ok(message.includes(`${git(root, 'rev-parse', '--short', taken)} "wip"`), message);
  git(root, 'reset', '-q', '--soft', 'HEAD~2');
  assert.deepEqual(call(root, 'abort').restored, ['CHANGELOG.md', 'package.json']);
  assert.deepEqual(fingerprint(root), before);
});

test('abort names the commit that has the release in it, and not a later one to the same file', (t) => {
  const root = repo_with(t);
  const { new: version } = ready(root, 'patch');
  git(root, 'commit', '-q', '-m', 'wip', 'package.json');
  const taken = git(root, 'rev-parse', '--short', 'HEAD');
  write(root, { 'package.json': { name: 'example', version, private: true } });
  git(root, 'commit', '-q', '-m', 'build: keep it private', 'package.json');
  const { message } = unchanged(root, 'abort');
  assert.ok(message.includes(`${taken} "wip"`), message);
});

const NOT_IN_HEAD = {
  'dropped by hand, whatever was committed after that': (root) => {
    start_over(root);
    commit(root, 'build: add a linter', {
      files: { 'package.json': { name: 'example', version: '1.2.3', devDependencies: { linter: '^11.2.4' } } },
    });
  },
  'committed as something else and reverted': (root) => {
    git(root, 'commit', '-q', '-a', '-m', 'wip');
    git(root, 'revert', '--no-edit', 'HEAD');
  },
};

for (const [name, change] of Object.entries(NOT_IN_HEAD)) {
  test(`abort forgets a release that was ${name}`, (t) => {
    const root = repo_with(t);
    ready(root, 'patch');
    change(root);
    const { files } = fingerprint(root);
    assert.deepEqual(call(root, 'abort'), { mode: 'aborted', old: '1.2.3', new: '1.2.4', restored: [] });
    assert.deepEqual(fingerprint(root).files, files);
    assert.equal(fingerprint(root).state, null);
  });
}

// ---------------------------------------------------------------- the plan's side of it

test('a driver that fails halfway is undone', (t) => {
  const root = repo_with(t, { files: { VERSION: '1.2.3\n', 'driver.sh': '#!/bin/sh\necho "$1" > VERSION\ntouch made.txt\nexit 3\n' }, driver: './driver.sh' });
  assert.equal(refused(root, 'patch').type, 'runtime');
});

test('config: a file that git ignores stops the release before anything is written', (t) => {
  const root = repo_with(t, { files: { '.gitignore': 'docs/\n' }, changelog: { path: 'docs/CHANGELOG.md' } });
  const { type, message } = refused(root, 'patch');
  assert.equal(type, 'config');
  assert.match(message, /docs\/CHANGELOG\.md/);
});

test('dirty_tree: a release that was never finished is named, with the way out', (t) => {
  const root = repo_with(t);
  plan(root, 'patch');
  const { type, message } = refused(root, 'minor');
  assert.equal(type, 'dirty_tree');
  assert.match(message, /1\.2\.4 was planned here and never finished.*`abort`/);
  call(root, 'abort');
  assert.equal(plan(root, 'minor').new, '1.3.0');
});

test('dirty_tree: a new file counts, even when git is set to keep quiet about them', (t) => {
  const root = repo_with(t);
  git(root, 'config', 'status.showUntrackedFiles', 'no');
  write(root, { 'draft.md': 'Later.\n' });
  const { type, message } = refused(root, 'patch');
  assert.equal(type, 'dirty_tree');
  assert.match(message, /draft\.md/);
});

test('a plan whose files were put back by hand is forgotten by the next one', (t) => {
  const root = repo_with(t);
  plan(root, 'patch');
  start_over(root);
  assert.equal(call(root, 'finish').error_type, 'no_plan');
  ready(root, 'minor');
  assert.equal(call(root, 'finish').tag, 'v1.3.0');
  commit(root, 'fix: order rows');
  assert.equal(plan(root, 'patch').new, '1.3.1');
});
