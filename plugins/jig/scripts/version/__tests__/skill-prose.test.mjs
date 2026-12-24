// Holds the skill's words to the engine: what the workflow reads from an answer has to be in
// one, every answer has to have its place in the workflow, the line that starts a release in
// Claude Code has to run, and what changes a repository stays the engine's to do.
// (plugins/jig/__tests__/installed.test.mjs runs the one that Codex gets.)

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ENV, engine, fill_section, release, scratch_repo } from './helpers/repo.mjs';

const PLUGIN = fileURLToPath(new URL('../../..', import.meta.url));
const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

const read_skill = (name) => readFileSync(join(PLUGIN, 'skills/version', name), 'utf8');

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
  const engine_files = ['release.mjs', ...readdirSync(join(PLUGIN, 'scripts/version/lib')).map((name) => join('lib', name))];
  const source = engine_files.map((name) => readFileSync(join(PLUGIN, 'scripts/version', name), 'utf8')).join('\n');
  const modes = [...source.matchAll(/\bmode: ([^,}\n]+)/g)].flatMap(([, value]) => [...value.matchAll(/'([\w-]+)'/g)].map(([, mode]) => mode));
  const errors = [...source.matchAll(/\brefuse\(\s*'(\w+)'/g)].map(([, type]) => type);
  assert.ok(modes.includes('planned') && modes.includes('pushed') && errors.includes('dirty_tree'), 'the engine names its answers');
  const workflow = read_skill('workflow.md');
  const told = (name) => workflow.includes(`\`${name}\``) || workflow.includes(`\`mode: "${name}"\``);
  assert.deepEqual([...new Set([...modes, ...errors])].filter((name) => !told(name)), []);
});

// Fenced or in a line, a piece of code is something to run or to read.
const code_in = (text) => [...text.matchAll(/```[^\n]*\n(.*?)```|`([^`\n]+)`/gs)].map(([, block, span]) => block ?? span);

for (const name of ['SKILL.md', 'codex/SKILL.md', 'workflow.md']) {
  test(`${name} has no git command that writes`, () => {
    const verbs = code_in(read_skill(name)).flatMap((code) => [...code.matchAll(/\bgit (?:-\S+ )*([\w-]+)/g)].map(([, verb]) => verb));
    assert.deepEqual(verbs.filter((verb) => !['diff', 'log', 'rev-parse', 'show'].includes(verb)), []);
  });
}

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
