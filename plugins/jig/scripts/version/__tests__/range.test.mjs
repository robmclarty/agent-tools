// Tests for the commits of a release: how each is read and sorted, which ones are left out,
// and how much of them fits in the plan.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, fit_range } from '../lib/range.mjs';
import { engine, git, refused, scratch_repo } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

// 1.2.3 is out, and `commits` came after it.
function repo_with(t, commits, config = {}) {
  return scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' } },
    config: { targets: [PACKAGE], ...config },
    commits: ['v1.2.3', ...commits],
  });
}

function planned(root, ...args) {
  const { out } = engine(root, ...args);
  assert.ok(Object.hasOwn(out, 'commits'), out.message);
  return out;
}

const subjects = (commits) => commits.map(({ subject }) => subject);

// ---------------------------------------------------------------- one commit

const READINGS = [
  ['feat: add export', '', { type: 'feat', scope: null, breaking: false, summary: 'add export' }],
  ['fix(parser): keep quotes', '', { type: 'fix', scope: 'parser', breaking: false, summary: 'keep quotes' }],
  ['Fix: keep quotes', '', { type: 'fix', scope: null, breaking: false, summary: 'keep quotes' }],
  ['feat(api)!: drop v1', '', { type: 'feat', scope: 'api', breaking: true, summary: 'drop v1' }],
  ['refactor!: drop v1', '', { type: 'refactor', scope: null, breaking: true, summary: 'drop v1' }],
  ['feat: add export', 'Rows too.\n\nBREAKING CHANGE: the old flag is gone', { type: 'feat', scope: null, breaking: true, summary: 'add export' }],
  ['feat: add export', 'BREAKING-CHANGE: the old flag is gone', { type: 'feat', scope: null, breaking: true, summary: 'add export' }],
  ['Drop the old flag', 'BREAKING: scripts that pass it stop', { type: null, scope: null, breaking: true, summary: 'Drop the old flag' }],
  ['docs: say what a BREAKING CHANGE: footer does', 'It marks a BREAKING CHANGE: one line.', { type: 'docs', scope: null, breaking: false, summary: 'say what a BREAKING CHANGE: footer does' }],
  ['Add export', '', { type: null, scope: null, breaking: false, summary: 'Add export' }],
  ['https://example.com: fix the link', '', { type: null, scope: null, breaking: false, summary: 'https://example.com: fix the link' }],
];

for (const [subject, body, expected] of READINGS) {
  test(`reads ${JSON.stringify(body === '' ? subject : `${subject} / ${body}`)}`, () => {
    assert.deepEqual(classify(subject, body), expected);
  });
}

// The table above has the forms that the convention knows. These are in use beside them.
const ALSO_BREAKING = [
  'Breaking: the old flag is gone',
  'breaking change: the old flag is gone',
  'Rows too.\n\nBREAKING CHANGES:\n\nThe old flag is gone.',
  '- Breaking: the old flag is gone',
  '  * BREAKING CHANGE: the old flag is gone',
  '**Breaking:** the old flag is gone',
  '- **Breaking changes**: the old flag is gone',
  'BREAKING CHANGE: no longer reads the old flag',
  'Breaking changes: none of the old flags work',
  'Breaking changes: none\n\nBREAKING CHANGE: the old flag is gone',
];

for (const body of ALSO_BREAKING) {
  test(`a commit breaks something when its body says ${JSON.stringify(body)}`, () => {
    assert.equal(classify('Drop the old flag', body).breaking, true);
  });
}

test('the word alone marks nothing', () => {
  for (const body of [
    'Breaking the line in two keeps it short.',
    'This is not breaking: the flag stays.',
    'No breaking changes.',
    'Adds --allow-breaking: it answers the question.',
    'breaking-point: where a line ends',
  ]) {
    assert.equal(classify('Add export', body).breaking, false, body);
  }
});

test("a template's line for it that says there are none marks nothing", () => {
  for (const body of [
    'Breaking changes: none',
    'BREAKING CHANGE: No.',
    '- **Breaking changes:** n/a',
    '**Breaking changes: none**',
    'BREAKING CHANGES:\n\nNone\n\nRefs: 12',
    'breaking: false',
  ]) {
    assert.equal(classify('Add export', body).breaking, false, body);
  }
});

// ---------------------------------------------------------------- the list in a plan

test('a plan lists the commits since the last release, newest first, each with what it is', (t) => {
  const root = repo_with(t, [
    { subject: 'feat(cli): add export', body: 'Writes CSV.\n\nAnd JSON.' },
    'fix: quote names',
    'test: cover names',
    'Tidy up',
  ]);
  const { commits, excluded, omitted, truncated } = planned(root, 'minor');
  const [, tidy, cover, quote, add] = [null, ...git(root, 'log', '-4', '--format=%h').split('\n')];
  const plain = { scope: null, breaking: false, body: '' };
  assert.deepEqual(commits, [
    { ...plain, sha: tidy, type: null, subject: 'Tidy up', section_hint: null },
    { ...plain, sha: cover, type: 'test', subject: 'test: cover names', section_hint: 'Internal' },
    { ...plain, sha: quote, type: 'fix', subject: 'fix: quote names', section_hint: 'Fixed' },
    { ...plain, sha: add, type: 'feat', scope: 'cli', subject: 'feat(cli): add export', body: 'Writes CSV.\n\nAnd JSON.', section_hint: 'Added' },
  ]);
  assert.deepEqual({ excluded, omitted, truncated }, { excluded: 0, omitted: 0, truncated: false });
});

test('a hint names only a section the repository uses, and typeMap can move it', (t) => {
  const root = repo_with(t, ['feat: add export', 'docs: explain export', 'perf: write faster', 'fix: quote names'], {
    changelog: { style: 'keep-a-changelog' },
    range: { typeMap: { perf: 'Fixed', feat: null } },
  });
  assert.deepEqual(planned(root, 'minor').commits.map(({ type, section_hint }) => [type, section_hint]), [
    ['fix', 'Fixed'], ['perf', 'Fixed'], ['docs', null], ['feat', null],
  ]);
});

test('merges and the releases in between are not changes', (t) => {
  const root = repo_with(t, ['feat: add export', 'v1.3.0-rc.1', 'fix: quote names'], { semver: { prerelease: { enabled: true } } });
  git(root, 'switch', '-q', '-c', 'side', 'HEAD~2');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'docs: explain export');
  git(root, 'switch', '-q', 'main');
  git(root, 'merge', '-q', '--no-ff', '-m', 'Merge branch side', 'side');
  assert.deepEqual(subjects(planned(root, 'minor').commits), ['docs: explain export', 'fix: quote names', 'feat: add export']);
});

test('the first release lists everything', (t) => {
  const root = scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '0.0.0' } },
    config: { targets: [PACKAGE] },
    commits: ['feat: add export'],
  });
  const { since, since_kind, commits } = planned(root, 'minor');
  assert.deepEqual({ since, since_kind }, { since: null, since_kind: null });
  assert.deepEqual(subjects(commits), ['feat: add export', 'feat: start']);
});

test('a history longer than one read of a pipe comes back whole', (t) => {
  const body = 'A long story. '.repeat(7000);
  const root = repo_with(t, Array.from({ length: 12 }, (_, i) => ({ subject: `fix: part ${i}`, body })));
  assert.equal(planned(root, 'patch').commits.length, 12);
});

// ---------------------------------------------------------------- left out by the config

const LEDGER = { range: { exclude: ['^chore\\(plan\\):', '^wip'] } };

test('what range.exclude matches is left out and counted', (t) => {
  const root = repo_with(t, ['chore(plan): start', 'feat: add export', 'wip', 'chore: tidy'], LEDGER);
  const { commits, excluded } = planned(root, 'minor');
  assert.deepEqual(subjects(commits), ['chore: tidy', 'feat: add export']);
  assert.equal(excluded, 2);
});

test('a commit that breaks something stays, whatever range.exclude says', (t) => {
  const root = repo_with(t, [{ subject: 'chore(plan): drop the old format', body: 'BREAKING CHANGE: older plans no longer load.' }, 'wip'], LEDGER);
  const { commits, excluded } = planned(root, 'major');
  assert.deepEqual(subjects(commits), ['chore(plan): drop the old format']);
  assert.equal(excluded, 1);
});

test('nothing since the last release stops the bump', (t) => {
  const { status, type, message } = refused(repo_with(t, []), 'patch');
  assert.equal(type, 'nothing_to_release');
  assert.equal(status, 0);
  assert.match(message, /since the last one/);
});

test('nothing but commits that are left out stops the bump and says how many', (t) => {
  const { type, message } = refused(repo_with(t, ['chore(plan): start', 'wip'], LEDGER), 'patch');
  assert.equal(type, 'nothing_to_release');
  assert.match(message, /range\.exclude`: 2/);
});

// ---------------------------------------------------------------- how much fits

const as_commit = (i, body) => ({ sha: `${i}`, type: 'fix', scope: null, breaking: false, subject: `fix: part ${i}`, body, section_hint: 'Fixed' });
const many = (length, body) => Array.from({ length }, (_, i) => as_commit(i, body));

test('one long body is cut at 1,500 characters', () => {
  const { commits, omitted, truncated } = fit_range([as_commit(1, 'x'.repeat(2000)), as_commit(2, 'short')]);
  assert.deepEqual(commits.map(({ body }) => body.length), [1500, 5]);
  assert.deepEqual({ omitted, truncated }, { omitted: 0, truncated: true });
});

test('a long list keeps every subject and the bodies of the newest', () => {
  const { commits, omitted, truncated } = fit_range(many(100, 'x'.repeat(1000)));
  assert.equal(commits.length, 100);
  assert.deepEqual({ omitted, truncated }, { omitted: 0, truncated: true });
  const with_body = commits.map(({ body }) => body !== '');
  const first_without = with_body.indexOf(false);
  assert.ok(first_without > 10, `only ${first_without} bodies`);
  assert.ok(!with_body.slice(first_without).includes(true));
  assert.ok(JSON.stringify(commits).length <= 40 * 1024 + commits.length + 1);
});

test('a list too long even without bodies says how many commits it left out', () => {
  const { commits, omitted, truncated } = fit_range(many(1000, ''));
  assert.ok(commits.length > 100);
  assert.equal(commits.length + omitted, 1000);
  assert.equal(truncated, true);
});

test('without bodies in the config there is nothing to cut', (t) => {
  const root = repo_with(t, [{ subject: 'fix: quote names', body: 'x'.repeat(2000) }], { range: { bodies: false } });
  const { commits, truncated } = planned(root, 'patch');
  assert.equal(commits[0].body, '');
  assert.equal(truncated, false);
});
