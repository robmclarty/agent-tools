import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { timingWindow, validTiming } from '../scripts/timing.mjs';
import { paired } from '../scripts/verify.mjs';
import { observe } from '../scripts/observer.mjs';
import { readProject, snapshot } from '../scripts/project.mjs';

const range = { hz: 60, from: 0, to: 6, minTicks: 3 };
const trials = bits => ['unrelated output', ...Array.from(bits, (bit, tick) =>
  'GODOT TIMING 60 ' + tick + (bit === '1' ? ' hit' : ' miss')), 'DONE'].join('\n');

test('require a measured contiguous window with misses on either side', () => {
  assert.equal(validTiming(range), true);
  for (const bad of [{ hz: 0 }, { minTicks: 0 }, { minTicks: 6 }, { to: 512 }, { from: -1 }, { to: 1.2 },
    { to: '5' }, { minFrames: 3 }]) assert.ok(!validTiming({ ...range, ...bad }));
  const report = timingWindow(trials('0111010'), range);
  assert.equal(report.reason, undefined);
  assert.deepEqual(report.timing, { ...range, outcomes: '0111010',
    longest: 3, window: [1, 3], durationMs: 50 });
  for (const pattern of ['0110110', '0000000']) {
    assert.equal(timingWindow(trials(pattern), range).reason, 'timing-window');
  }
  for (const pattern of ['1111000', '0000111']) {
    assert.equal(timingWindow(trials(pattern), range).reason, 'timing-boundary');
  }
});

test('missing, duplicate, invalid and inconsistent samples cannot pass on completion alone', () => {
  const log = trials('0111000');
  for (const bad of ['DONE', log + '\n' + log, log.replaceAll('60 ', '120 '), log.replace('60 3', '120 3'),
    log.replace('60 1', '60 0'), log.replace('miss', 'unknown'), log.replace(' 60 ', ' 0 ')]) {
    assert.deepEqual(timingWindow(bad, range), { reason: 'timing-samples' });
  }
});

test('two sufficiently wide but different windows cannot verify as a pair', () => {
  const attempt = bits => ({ inputs: 'same', result: { verdict: 'passed',
    timing: timingWindow(trials(bits), range).timing } });
  const current = { source: 'passed', inputs: 'same', lastPack: { verdict: 'passed', source: 'matched', digest: 'pack' } };
  const pack = { ...attempt('0111000'), digest: 'pack' };
  assert.equal(paired(attempt('0011100'), pack, current), 'timing-drift');
  assert.equal(paired(attempt('0111000'), pack, current), 'passed');
  pack.result.timing.hz = 120;
  assert.equal(paired(attempt('0111000'), pack, current), 'timing-drift');
});

test('doctor flags different timing on a matching rebuilt pack without publishing the sample stream', () => {
  const game = readProject(fileURLToPath(new URL('../examples/skiplight/', import.meta.url)));
  const { inputs, runtimeHash, driverHash } = snapshot(game, 'release');
  const row = (target, outcomes) => ({ type: 'run', repo: 'skiplight',
    test: { inputs, runtimeHash, driverHash, target, scenario: 'release', tool: 'current', engine: '4.8' },
    result: { verdict: 'passed', timing: { outcomes, hz: 60 } } });
  const rows = [row('source', '01110'), row('rebuilt-pack', '00110')];
  const result = observe(game, '4.8', rows, 'current');
  assert.equal(result.state, 'attention');
  assert.equal(result.scenarios.find(s => s.name === 'release').timingDrift, true);
  assert.ok(!JSON.stringify(result).includes('outcomes'));
  assert.equal(observe(game, '4.8', rows, 'new').state, 'unknown');
});

test('Skiplight catches dropped input, accidental replay and perfect-input-only tuning, then verifies a healthy game',
  { skip: process.env.GODOT_REAL !== '1', timeout: 300000 }, t => {
    const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'skiplight trial '));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const cli = fileURLToPath(new URL('../scripts/godot.mjs', import.meta.url));
    cpSync(new URL('../examples/skiplight/', import.meta.url), cwd, { recursive: true,
      filter: path => !/\/(?:\.godot|\.local|builds)$/.test(path) });
    const main = join(cwd, 'main.gd');
    const original = readFileSync(main, 'utf8');
    const run = (args, status) => {
      const trial = spawnSync(process.execPath, [cli, ...args, '--trace'], { cwd, encoding: 'utf8', timeout: 120000 });
      assert.equal(trial.status, status, trial.stderr || trial.stdout);
      return { ...JSON.parse(trial.stdout), trace: trial.stderr };
    };
    for (const [mutation, expected] of [
      ['if paused:\n\t\t\tcharge = 0', 'frozen during pause'],
      ['if phase == Phase.WIN and key == KEY_RIGHT:\n\t\tphase = Phase.CHARGE', 'unrelated key and echo'],
    ]) {
      const anchor = 'if key != KEY_SPACE';
      writeFileSync(main, original.replace(anchor, mutation + '\n\t' + anchor));
      const broken = run(['playtest', 'jump'], 1);
      assert.ok(broken.result.reasons.includes('assertion'));
      assert.ok(broken.trace.includes('FAILED ' + expected), broken.trace);
    }
    writeFileSync(main, original.replace('const RADIUS := 72', 'const RADIUS := 2'));
    // A single dead-center replay still works at this width.
    assert.equal(run(['playtest', 'jump'], 0).result.verdict, 'passed');
    const narrow = run(['playtest', 'release'], 1).result;
    assert.equal(narrow.complete, true);
    assert.deepEqual(narrow.reasons, ['timing-window']);
    assert.deepEqual(narrow.timing.window, [54, 54]);
    writeFileSync(main, original);
    const verified = run(['verify', '--all', '--preset', 'macOS'], 0);
    assert.deepEqual(verified.scenarios.map(s => s.verdict), ['passed', 'passed']);
    const release = verified.scenarios.find(s => s.name === 'release');
    assert.deepEqual(release.source.result.timing.window, [42, 66]);
    assert.deepEqual(release.source.result.timing, release.pack.result.timing);
  });
