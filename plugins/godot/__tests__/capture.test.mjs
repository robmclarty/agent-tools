import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { meters, capture } from '../scripts/capture.mjs';

test('partial stream chunks, a black frame, stereo cancellation and full-scale amplitude', () => {
  const m = meters({ channels: 2, sample_rate: 48000 });
  const data = Buffer.concat([Buffer.alloc(576), Buffer.alloc(576, 240), Buffer.alloc(576, 240)]);
  for (let offset = 0; offset < data.length; offset += 53) m.video.push(data.subarray(offset, offset + 53));
  const signal = Buffer.alloc(16);
  for (const [i, f] of [1, -1, 0, 0].entries()) signal.writeFloatLE(f, 4 * i);
  for (const byte of signal) m.pcm.push(Buffer.of(byte));
  const result = m.read();
  assert.equal(result.frames, 3);
  assert.equal(result.nearBlackFrames, 1);
  assert.equal(result.longestIdenticalRun, 2);
  assert.equal(result.changedFrames, 1);
  assert.equal(result.audio.signal, 'detected');
  assert.equal(result.audio.atFullScale, 2);
  assert.equal(result.audio.rmsDbFS, -3);
  m.pcm.push(Buffer.of(1));
  assert.throws(() => m.read(), /Incomplete/);
});

test('reject malformed frame limits before opening the recording', async () => {
  for (const option of ['max-still-frames', 'max-black-frames']) {
    for (const value of ['', '00', '01', '-1', '0.1', '1e3', ' 1', '1 ', '1000000000', ['1']]) {
      await assert.rejects(capture('missing', { [option]: value }), new RegExp('--' + option));
    }
  }
  await assert.rejects(capture('missing', { 'max-still-frames': '0' }), /positive count/);
});

test('opt-in capture limits reject a hold despite motion and count separated black frames',
  { skip: process.env.GODOT_MEDIA_TEST !== '1', timeout: 45000 }, t => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), 'hold check '));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const movie = join(dir, 'partial freeze.mkv');
    const frames = [0, 80, 80, 80, 80, 0, 180];
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '32x18',
      '-i', 'pipe:0', '-c:v', 'ffv1', movie], { input: Buffer.concat(frames.map(y => Buffer.alloc(576, y))) });
    const runner = fileURLToPath(new URL('../scripts/godot.mjs', import.meta.url));
    const run = (status, ...flags) => {
      const r = spawnSync(process.execPath, [runner, 'capture', movie, '--require-motion', ...flags],
        { encoding: 'utf8', timeout: 10000 });
      assert.equal(r.status, status, r.stderr || r.stdout);
      return JSON.parse(r.stdout);
    };
    const baseline = run(0);
    assert.equal(baseline.longestIdenticalRun, 4);
    assert.equal(baseline.nearBlackFrames, 2);
    assert.equal(baseline.changedFrames, 3);
    assert.ok(!('maxStillFrames' in baseline) && !('maxBlackFrames' in baseline));
    const boundary = run(0, '--max-still-frames', '4', '--max-black-frames', '2');
    assert.equal(boundary.verdict, 'decoded');
    assert.equal(boundary.maxStillFrames, 4);
    assert.equal(boundary.maxBlackFrames, 2);
    const failed = run(1, '--max-still-frames', '3', '--max-black-frames', '0');
    assert.equal(failed.verdict, 'attention');
    assert.equal(failed.sha256, baseline.sha256);
    assert.equal(failed.maxBlackFrames, 0);
    assert.deepEqual(failed.gaps, ['still-frame-limit', 'black-frame-limit']);
    assert.deepEqual(run(1, '--max-black-frames', '1').gaps, ['black-frame-limit']);
    assert.deepEqual(run(1, '--max-still-frames', '3').gaps, ['still-frame-limit']);
  });

test('decode a fixed recording, distinguish a missing track from silence and reject an unexpected frame count',
  { skip: process.env.GODOT_MEDIA_TEST !== '1', timeout: 45000 }, async t => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), 'media check '));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const render = (name, video, audio) => {
      const path = join(dir, name + '.mkv');
      execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', video + '=size=96x54:rate=10:duration=1',
        ...(audio ? ['-f', 'lavfi', '-i', audio, '-c:a', 'pcm_s16le'] : []), '-c:v', 'ffv1', path]);
      return path;
    };
    const options = { 'require-audio': true, 'require-motion': true, 'expect-frames': '10' };
    const moving = render('moving', 'testsrc2', 'anoisesrc=d=1:r=48000:a=0.1:seed=42');
    const proof = await capture(moving, { ...options, 'max-still-frames': '2', 'max-black-frames': '0' });
    assert.equal(proof.verdict, 'decoded');
    assert.equal(proof.frames, 10);
    assert.equal(proof.audio.frames, 48000);
    assert.equal(proof.audio.seconds, 1);
    assert.ok(proof.audio.peakDbFS > -21 && proof.audio.peakDbFS < -19);
    assert.ok(!JSON.stringify(proof).includes(dir));
    const absent = await capture(render('blank', 'color', null), options);
    assert.deepEqual(absent.gaps, ['no-visible-change', 'no-audio']);
    assert.equal(absent.audio, null);
    const muted = await capture(render('muted', 'testsrc2', 'anullsrc=d=1:r=48000'), { ...options, 'expect-frames': '12' });
    assert.equal(muted.verdict, 'attention');
    assert.deepEqual(muted.gaps, ['unexpected-frame-count', 'quiet-or-silent']);
    assert.equal(muted.audio.peakDbFS, null);
    symlinkSync(moving, join(dir, 'alias.mkv'));
    await assert.rejects(capture(join(dir, 'alias.mkv'), options), /without links/);
    await assert.rejects(capture(moving, { 'expect-frames': '0' }), /positive count/);
  });
