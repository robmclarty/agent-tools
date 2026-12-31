import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { native } from '../scripts/native.mjs';
import { digest } from '../scripts/project.mjs';

const cli = fileURLToPath(new URL('../scripts/godot.mjs', import.meta.url));

// A trusted test program with the same argument positions as the release executable.
function fixture(t, script) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'native test '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'Game Export');
  writeFileSync(path, '#!/bin/sh\nset -eu\n' + script + '\n', { mode: 0o700 });
  return path;
}

test('native CLI runs a selected binary in private directories with literal game arguments and no credentials', t => {
  const path = fixture(t, [
    'test "$1 $2" = "--headless --log-file"',
    'test "$4 $5 $6 $7 $8" = "--fixed-fps 60 --quit-after 1600 --"',
    'test "$9" = "--tour"',
    'test "${10}" = \'private $(exit 7)\'',
    'test -z "${SECRET_TOKEN:-}"',
    'test "$HOME" = "$XDG_DATA_HOME" && test "$HOME" = "$TMPDIR" || exit 8',
    'test -d "$HOME" && test "$HOME" != "$PWD" || exit 9',
    'printf "%s\\n" "$HOME" "$PWD" "$3" > "$0.paths"',
    'echo "TRACE 1" > "$3"',
    'printf "TRACE 1\\r\\ninterlude\\nTRACE 2\\n"',
  ].join('\n'));
  const invoke = extra => spawnSync(process.execPath, [cli, 'native', path, '--limit', '1600',
    '--arg=--tour', '--arg=private $(exit 7)', '--marker', 'TRACE 1', '--marker', 'TRACE 2', ...extra], {
    encoding: 'utf8', timeout: 10000, env: { ...process.env, SECRET_TOKEN: 'secret' },
  });
  const ok = invoke([]);
  assert.equal(ok.status, 0, ok.stderr || ok.stdout);
  assert.equal(ok.stderr, '');
  assert.doesNotMatch(ok.stdout, /native test|TRACE|private|Game Export/);
  const report = JSON.parse(ok.stdout);
  assert.equal(report.verdict, 'passed');
  assert.equal(report.matched, 2);
  assert.equal(report.logRead, true);
  assert.equal(report.executableSha256, digest(readFileSync(path)));
  for (const scratch of readFileSync(path + '.paths', 'utf8').trim().split('\n')) assert.ok(!existsSync(scratch));
  const missing = invoke(['--marker', 'NEVER']);
  assert.equal(missing.status, 1, missing.stderr);
  assert.deepEqual(JSON.parse(missing.stdout).reasons, ['no-completion']);
  assert.equal(invoke(['--archive', path]).status, 2);
});

test('exit zero does not cover ignored arguments, missing or misordered exact stdout lines', async t => {
  const path = fixture(t, [
    'echo "DONE" >&2',
    'echo "DONE" > "$3"',
    'echo "prefix DONE"',
    'echo "DONE "',
    'echo "STOP"',
    'echo "START"',
  ].join('\n'));
  for (const marker of [['DONE'], ['START', 'STOP'], ['STOP', 'STOP']]) {
    const result = await native(path, { marker });
    assert.equal(result.exit, 0);
    assert.equal(result.complete, false);
    assert.equal(result.verdict, 'failed');
    assert.deepEqual(result.reasons, ['no-completion']);
  }
  const noLog = await native(fixture(t, 'echo READY'), { marker: ['READY'] });
  assert.equal(noLog.logRead, false);
  assert.equal(noLog.verdict, 'passed');
});

test('a marker cannot hide late faults, timeout, partial output or nonzero exit', async t => {
  for (const [script, reason] of [
    ['echo "SCRIPT ERROR: private details" > "$3"', 'engine-error'],
    ['echo "Objects leaked at exit" >&2', 'shutdown'],
    ['echo "1 failure"', 'assertion'],
    ['exit 45', 'process'],
    ['exec sleep 10', 'timeout'],
    ['head -c 1050000 /dev/zero > "$3"', 'output-limit'],
    ['head -c 1050000 /dev/zero', 'output-limit'],
    ['ln -s "$0" "$3"', 'invalid-log'],
  ]) {
    const result = await native(fixture(t, 'echo READY\n' + script), { marker: ['READY'], timeout: '1' });
    assert.equal(result.verdict, 'failed', script);
    assert.ok(result.reasons.includes(reason), JSON.stringify(result));
    assert.doesNotMatch(JSON.stringify(result), /private details|READY/);
  }
});

test('invalid options and indirect programs are rejected before launch', async t => {
  const path = fixture(t, 'echo READY > "$0.ran"');
  symlinkSync(path, path + '.link');
  for (const invalid of ['godot', path + '.link', path + '.missing', path + '/..']) {
    await assert.rejects(native(invalid, { marker: ['READY'] }));
  }
  for (const bad of [{ marker: [] }, { marker: [''] }, { marker: ['A\nB'] }, { marker: [' '] },
    { limit: '3.5' }, { timeout: '0' }, { timeout: '1801' }, { arg: ['\0'] }]) {
    await assert.rejects(native(path, { marker: ['READY'], ...bad }));
  }
  assert.ok(!existsSync(path + '.ran'));
});
