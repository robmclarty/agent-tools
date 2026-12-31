import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, symlinkSync, unlinkSync } from 'node:fs';
import { judge, replay } from '../scripts/verdict.mjs';
import { decide, history, index, note, recordRun, review } from '../scripts/memory.mjs';

const observations = JSON.parse(readFileSync(new URL('../fixtures/rehearsals.json', import.meta.url)));
const result = output => judge({ output, marker: 'DONE', exit: 0 });
test('failure locations name only staged scripts and a bounded pair of frames for the first error', () => {
  const scripts = new Map([['/tmp/private/driver.gd', 'driver'], ['res://secret.gd', 'slot']]);
  const probe = (...lines) => judge({ scripts, output: lines.join('\n'), marker: 'DONE', exit: 0 });
  const failed = probe('DONE', 'errors=1', 'ERROR: personal detail', 'at: bad (/tmp/other.gd:3)',
    'GDScript backtrace (most recent call first):', '[0] fn (/tmp/private/driver.gd:11)',
    '[1] fn (/tmp/private/driver.gd:11)', '[2] other (res://secret.gd:102)',
    '[3] fn (/tmp/private/driver.gd:23)', 'ERROR: next');
  assert.deepEqual(failed.sites, [{ file: 'driver', line: 11 }, { file: 'slot', line: 102 }]);
  assert.doesNotMatch(JSON.stringify(failed), /personal|private|secret|other/);
  assert.ok(!probe('DONE', 'at: bad (res://secret.gd:7)').sites);
  assert.ok(!probe('ERROR: no', 'at: a (res://secret.gd:999999999999)', 'ERROR: b', 'at: b (res://secret.gd:2)').sites);
  assert.ok(!probe('ERROR: once', ...Array(16).fill('line'), 'at: b (res://secret.gd:2)').sites);
});
test('the four observed regressions distinguish a clean exit, a completion and a clean run', () => {
  const comparison = replay(observations);
  assert.equal(comparison.rows.length, 4);
  assert.equal(comparison.exitFalsePasses, 2);
  assert.equal(comparison.markerFalsePasses, 1);
  assert.equal(comparison.disagreements, 0);
  assert.throws(() => replay({ cases: [] }), /Empty/);
});
test('shutdown, process and missing coverage override success, ANSI and CRLF are tolerated', () => {
  assert.equal(result('INFO\r\n\x1b[32mDONE\x1b[0m\r\n').verdict, 'passed');
  assert.equal(result('NOT DONE').verdict, 'incomplete');
  for (const text of ['SCRIPT ERROR: nil', 'ObjectDB instances leaked at exit', 'Parse Error',
    'FAIL: cue', '2 failures', 'ERROR: resources still in use at exit']) {
    assert.equal(result('DONE\n' + text).verdict, 'failed');
  }
  for (const fields of [{ exit: 3 }, { signal: 'SIGTERM' }, { missing: ['x'] }, { timedOut: true }, { truncated: true }]) {
    assert.notEqual(judge({ exit: 0, output: 'DONE', marker: 'DONE', ...fields }).verdict, 'passed');
  }
  for (const text of ['0 checks, 0 failures', '0 checks over 12 plans, 0 failures', 'Executed test cases (0/36)', 'No tests found']) {
    assert.equal(result(text + '\nDONE').verdict, 'incomplete');
  }
  assert.equal(result('100 checks, 0 failures\nDONE').verdict, 'passed');
  assert.equal(result('10 checks, 0 tests failed\nDONE').verdict, 'passed');
  assert.equal(result('Required check skipped\nDONE').verdict, 'incomplete');
});
function store(t) {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'game memories '));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  return folder;
}
function run(dir, repo, key, output = 'DONE') {
  const verdict = { phase: 'play', ...result(output) };
  return recordRun(dir, { test: { repo, scenario: key, inputs: key }, result: verdict, phases: [verdict] });
}
test('evidence is immutable, repairs stay local, altered or missing events cannot clear a warning', t => {
  const dir = store(t), first = run(dir, 'lab', 'counter', 'SCRIPT ERROR: sample\nDONE');
  const entries = history(dir);
  assert.equal(index(dir, entries).index, 'missing');
  const repaired = index(dir, entries, true);
  assert.equal(repaired.falsePassesPrevented, 1);
  assert.equal(index(dir, entries, true).index, 'current');
  const file = join(dir, 'index.json');
  const original = readFileSync(file);
  writeFileSync(file, '{');
  assert.equal(index(dir, history(dir), true).index, 'rebuilt');
  assert.deepEqual(original, readFileSync(file));
  const event = join(dir, 'history', first + '.json');
  writeFileSync(event, '{"pretend":"passed"}');
  assert.throws(() => history(dir), /changed/);
  unlinkSync(event);
  assert.throws(() => index(dir, history(dir), true), /missing events/);
  assert.deepEqual(original, readFileSync(file));
});
test('a local lesson becomes a shared proposal without exporting the private explanations', t => {
  const a = store(t), b = store(t), owner = store(t);
  const tag = (dir, ref) => note(dir, history(dir),
    { run: ref, tag: 'repeat-gesture', kind: 'tool', why: 'local-only example' });
  const one = run(a, 'first-game', 'leap');
  const aNote = tag(a, one);
  assert.equal(tag(a, one), aNote);
  assert.equal(review([history(a), history(a)]).proposals[0].scope, 'game');
  tag(b, run(b, 'second-game', 'turn'));
  const gather = () => [history(a), history(b), history(owner)];
  const combined = review(gather());
  assert.equal(combined.runs, 2);
  assert.equal(combined.proposals[0].scope, 'plugin');
  assert.ok(!JSON.stringify(combined).includes('local-only'));
  const choice = { ...combined.proposals[0], outcome: 'defer', why: 'Need more observations' };
  const before = decide(owner, gather().flat(), choice);
  assert.equal(review(gather()).proposals[0].status, 'defer');
  assert.equal(decide(owner, gather().flat(), choice), before);
  tag(a, run(a, 'first-game', 'recover'));
  const after = review(gather()).proposals[0];
  assert.equal(after.status, 'reconsider');
  assert.equal(after.prior, before);
  assert.throws(() => decide(owner, gather().flat(), choice), /evidence changed/);
  assert.throws(() => tag(a, 'absent'), /existing run/);
});
test('corrupt links are refused before a private report can be written elsewhere', t => {
  const dir = store(t), destination = store(t);
  symlinkSync(destination, join(dir, 'history'));
  assert.throws(() => history(dir), /links/);
  assert.throws(() => run(dir, 'lab', 'case'), /links/);
});
