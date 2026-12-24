// Holds the skill's words to the engine: what the workflow reads from an answer has to be in
// one, every answer has to have its place in the workflow, the line that starts a release in
// Claude Code has to run, and what changes a repository stays the engine's to do.
// (plugins/jig/__tests__/installed.test.mjs runs the one that Codex gets.) The same goes for
// the README and the config template: what they show has to be what the engine takes.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse_args } from '../lib/args.mjs';
import { expand_config, unknown_keys } from '../lib/config.mjs';
import { ENV, commit, engine, fill_section, release, scratch_repo, write } from './helpers/repo.mjs';

const PLUGIN = fileURLToPath(new URL('../../..', import.meta.url));
const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

const read_skill = (name) => readFileSync(join(PLUGIN, 'skills/version', name), 'utf8');
const README = readFileSync(join(PLUGIN, 'README.md'), 'utf8');

// Every `mode` and `error_type` that the engine has a word for.
const SOURCE = ['release.mjs', ...readdirSync(join(PLUGIN, 'scripts/version/lib')).map((name) => join('lib', name))]
  .map((name) => readFileSync(join(PLUGIN, 'scripts/version', name), 'utf8')).join('\n');
const MODES = [...new Set([...SOURCE.matchAll(/\bmode: ([^,}\n]+)/g)]
  .flatMap(([, value]) => [...value.matchAll(/'([\w-]+)'/g)].map(([, mode]) => mode)))];
const ERRORS = [...new Set([...SOURCE.matchAll(/\brefuse\(\s*'(\w+)'/g)].map(([, type]) => type))];

// Fenced or in a line, a piece of code is something to run or to read.
const code_in = (text) => [...text.matchAll(/```[^\n]*\n(.*?)```|`([^`\n]+)`/gs)].map(([, block, span]) => block ?? span);

// The names in the steps of a release: a path like `settings.changelog.path`, or a word with an
// underscore in it, wherever in the answer that may be. From the step that calls `finish` on,
// the words are its modes, and `push` is what it says of the push.
const STEPS = read_skill('workflow.md').split('## Steps — repair-skew')[0];
const [PLANNED, FINISHED] = STEPS.split('**Call `finish`.**');
const PATHS = /`((?:settings|changelog|format|voice|files\[\])(?:\.\w+)+)`/g;
const WORDS = /`([a-z]+(?:_[a-z]+)+)`/g;
const names = (text, pattern) => [...new Set([...text.matchAll(pattern)].map(([, name]) => name))];
const at = (answer, path) => path.replace('[]', '.0').split('.').reduce((value, key) => value?.[key], answer);

test('every name that the workflow reads from a release is in the answers', (t) => {
  // A release with something to say under each of them.
  const root = scratch_repo(t, {
    files: {
      'package.json': { name: 'example', version: '1.2.3' },
      'plugin.json': { name: 'example', version: '1.1.0' },
      'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n\n- Search.\n\n## [1.2.3] - 2026-01-01\n\n- Start.\n',
      '.claude/version.md': 'The tag starts nothing.\n',
    },
    config: {
      targets: [PACKAGE, { ...PACKAGE, path: 'plugin.json' }],
      changelog: { style: 'keep-a-changelog', linkRef: 'https://example.com/v{version}' },
    },
  });
  const planned = engine(root, 'minor').out;
  assert.equal(planned.new, '1.3.0', planned.message);
  const paths = names(STEPS, PATHS);
  const words = names(PLANNED, WORDS);
  assert.ok(paths.length > 5 && words.length > 0, 'the workflow names what it reads');
  assert.deepEqual(paths.filter((path) => at(planned, path) === undefined), []);
  assert.deepEqual(words.filter((word) => !JSON.stringify(planned).includes(`"${word}":`)), []);

  fill_section(root, planned, '');
  const finished = release(root, 'finish').out;
  assert.equal(finished.mode, 'finished', finished.message);
  const left = names(FINISHED, /`(push\.\w+)`/g);
  assert.ok(left.length > 0, 'the workflow names what is left to do');
  assert.deepEqual(left.filter((path) => at(finished, path) === undefined), []);
});

test('the workflow says what to do with every answer and every error of the engine', () => {
  assert.ok(MODES.includes('planned') && MODES.includes('pushed') && ERRORS.includes('dirty_tree'), 'the engine names its answers');
  const workflow = read_skill('workflow.md');
  const told = (name) => workflow.includes(`\`${name}\``) || workflow.includes(`\`mode: "${name}"\``);
  assert.deepEqual([...MODES, ...ERRORS].filter((name) => !told(name)), []);
});

test('for a candidate that breaks something the skill offers the bump it needs, and no fixed one', () => {
  const [, steps] = read_skill('workflow.md').match(/\n## Steps — confirm\n(.*?)\n## /s);
  assert.ok(steps.includes('the `required` bump there, with `--pre`'));
  assert.deepEqual(code_in(steps).filter((code) => /^(?:patch|minor|major) --pre\b/.test(code)), []);
});

test('a push that origin turns down comes with the way out, in the workflow and the README', () => {
  // What is said of `push_failed`, up to the next answer or the end of the row.
  const [, step] = read_skill('workflow.md').match(/- `push_failed` →(.*?)\n   - `/s);
  const [, row] = README.match(/`push_failed` when (.*) \|/);
  for (const said of [step, row]) assert.match(said, /`origin`[\s\S]*merge[\s\S]*rebase/);
});

test('the skill and the README say that `--tag-only` pushes what the config pushes', () => {
  const [, argument] = read_skill('SKILL.md').match(/\n- `--tag-only` —(.*?)\n- `/s);
  const [, passage] = README.match(/\n\/jig:version --tag-only\n```\n(.*?)\n### /s);
  for (const said of [argument, passage]) assert.match(said, /config push[\s\S]*pushed/);
});

for (const name of ['SKILL.md', 'codex/SKILL.md', 'workflow.md']) {
  test(`${name} has no git command that writes`, () => {
    const verbs = code_in(read_skill(name)).flatMap((code) => [...code.matchAll(/\bgit (?:-\S+ )*([\w-]+)/g)].map(([, verb]) => verb));
    assert.deepEqual(verbs.filter((verb) => !['diff', 'log', 'rev-parse', 'show'].includes(verb)), []);
  });
}

test('the Codex skill asks for approval of every call, since each writes in `.git`', () => {
  const calls = SOURCE.match(/const CALLS = \{ (.+) \};/)[1].split(', ');
  assert.ok(calls.includes('plan') && calls.includes('push'), 'the engine names its calls');
  const paragraph = read_skill('codex/SKILL.md').split('\n\n').find((each) => each.includes('`.git`')) ?? '';
  assert.match(paragraph, /Request approval/);
  assert.deepEqual(calls.filter((call) => !paragraph.includes(`\`${call}\``)), []);
});

test('Claude Code grants the engine, reading, editing and `git show`, and nothing else', () => {
  const [, granted] = read_skill('SKILL.md').match(/^allowed-tools: (.+)$/m);
  assert.deepEqual(granted.split(', '), [
    'Read', 'Edit', 'Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/version/release.mjs*)', 'Bash(git show*)',
  ]);
});

test("Claude Code's own line starts a release, and the skill may run it", (t) => {
  const root = scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' } },
    config: { targets: [PACKAGE] },
  });
  const skill = read_skill('SKILL.md');
  const [, line] = skill.match(/!`([^`]+)`/);
  const [, allowed] = skill.match(/Bash\((node [^)]*)\*\)/);
  assert.ok(line.startsWith(allowed), `${line} isn't under ${allowed}`);
  // Claude Code puts both values into the text and hands it to a shell.
  const command = line.replace('${CLAUDE_PLUGIN_ROOT}', `'${PLUGIN}'`).replace('$ARGUMENTS', 'minor');
  const { status, stdout, stderr } = spawnSync('sh', ['-c', command], { cwd: root, encoding: 'utf8', env: ENV });
  assert.equal(status, 0, stderr);
  assert.equal(JSON.parse(stdout).new, '1.3.0');
});

// ---------------------------------------------------------------- the README and the template

test('the README has every argument that the engine takes and every answer that it gives', () => {
  const [, forms] = parse_args(['nonsense']).error.match(/\(expected (.+)\)\.$/);
  const words = [...forms.replace(/<\w+>/g, '').matchAll(/(?:--)?[a-z][a-z-]*/g)].map(([word]) => word);
  assert.ok(words.includes('patch') && words.includes('--dry-run'), 'the engine names its arguments');
  const told = code_in(README).flatMap((code) => code.split(/\s+/));
  assert.deepEqual([...words, ...MODES].filter((word) => !told.includes(word)), []);
});

const CONFIGS = [...README.matchAll(/```json\n(.*?)```/gs)].map(([, block]) => JSON.parse(block));

test('every config in the README loads, and has no key that nothing reads', () => {
  assert.ok(CONFIGS.length > 0, 'the README has configs');
  for (const config of CONFIGS) {
    expand_config(config);
    assert.deepEqual(unknown_keys(config), []);
  }
});

test('the template shows every key at its default', () => {
  const template = readFileSync(join(PLUGIN, 'templates/version.example.jsonc'), 'utf8');
  const config = JSON.parse(template.replace(/("(?:[^"\\]|\\.)*")|\/\/.*/g, (_, string = '') => string));
  assert.deepEqual(config, expand_config({ targets: config.targets }));
});

test("the README's way from a version skill of your own works step by step", (t) => {
  // The repository that it describes, a fix after its last release.
  const root = scratch_repo(t, {
    files: {
      'package.json': { name: 'example', version: '1.2.3' },
      '.claude/skills/version/SKILL.md': 'Bump package.json, commit, tag and push the tag.\n',
      'CHANGELOG.md': '# Changelog\n\n## [1.2.3] - 2026-01-02\n\n### Added\n\n- Start.\n',
    },
    commits: [{ subject: 'chore: release 1.2.3', tag: 'v1.2.3' }, 'fix: quote names'],
  });
  const [, walk] = README.match(/\n### From a version skill of your own\n(.*?)\n### /s);
  const [, config] = walk.match(/```json\n(.*?)```/s);

  const found = engine(root, 'init').out;
  assert.equal(found.existing.bespoke_skill, '.claude/skills/version/SKILL.md');
  assert.equal(found.changelog.heading, expand_config(JSON.parse(config)).changelog.heading);

  write(root, { '.claude/version.json': config });
  assert.deepEqual(engine(root, 'doctor').out.findings, []);

  assert.equal(engine(root, 'patch', '--dry-run').out.error_type, 'dirty_tree');
  commit(root, 'chore: move to jig');
  const { out } = engine(root, 'patch', '--dry-run');
  assert.deepEqual([out.mode, out.new, out.tag, out.commits.length], ['dry-run', '1.2.4', 'v1.2.4', 2], out.message);
});
