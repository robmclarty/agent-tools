import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { exported, host, steps, web } from '../scripts/web.mjs';

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'web rehearsal '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['index.html', 'index.js', 'index.wasm', 'index.pck', 'index.audio.worklet.js', 'private.json']) {
    writeFileSync(join(root, name), name);
  }
  return root;
}

test('bounded viewport and click list, fixed allowlist and no directory traversal', t => {
  assert.deepEqual(steps(undefined, ['10,20']).points, [{ x: 10, y: 20 }]);
  assert.deepEqual(steps(undefined, ['10,20,same']).points, [{ x: 10, y: 20, same: true }]);
  assert.throws(() => steps(undefined, ['10,20,ignore']));
  for (const input of [[], ['800,20'], ['10,450'], ['-1,0'], ['1,0.5'], Array(7).fill('1,1')]) {
    assert.throws(() => steps('800x450', input));
  }
  assert.throws(() => steps('4000x900', ['2,3']));
  const root = fixture(t);
  const files = exported(root);
  assert.equal(files.get('/index.wasm').contentType, 'application/wasm');
  assert.equal(files.get('/index.audio.worklet.js').contentType, 'text/javascript');
  assert.ok(!files.has('/private.json'));
  symlinkSync(join(root, 'private.json'), join(root, 'index.worker.js'));
  assert.throws(() => exported(root), /regular files/);
});

test('a changed browser PCK is rejected before opening a browser or creating a capture', async t => {
  const dir = fixture(t);
  await assert.rejects(web(dir, { frames: join(dir, 'frames'), playwright: 'unused', click: ['30,60'],
    'expect-pack': 'a'.repeat(64) }), /differs from the expected digest/);
});

test('private asset server serves just the selected bytes on its own origin',
  { skip: process.env.GODOT_WEB_TEST !== '1' }, async t => {
    const responses = new Set();
    const server = await host(exported(fixture(t)), responses);
    t.after(() => server.close());
    const origin = new URL(server.base).origin;
    assert.equal((await fetch(origin + '/index.html')).status, 404);
    assert.equal((await fetch(server.base + '/private.json')).status, 404);
    assert.equal((await fetch(server.base + '/index.js', { method: 'POST' })).status, 404);
    assert.equal((await fetch(server.base + '/index.js', { headers: { origin: 'https://another.invalid' } })).status, 404);
    assert.equal(await (await fetch(server.base + '/index.pck')).text(), 'index.pck');
    assert.deepEqual([...responses], ['/index.pck']);
  });

test('opt-in Web export fixture handles actual clicks, a miss and the audio worklet scripts',
  { skip: !process.env.GODOT_WEB_LAB || !process.env.GODOT_PLAYWRIGHT, timeout: 180000 }, async t => {
    const dir = fixture(t);
    const click = (name, points) => web(process.env.GODOT_WEB_LAB, { frames: join(dir, name),
      playwright: process.env.GODOT_PLAYWRIGHT, click: points });
    const result = await click('positive', ['400,225', '400,225']);
    assert.equal(result.verdict, 'captured');
    assert.equal(result.pictures.length, 6);
    assert.ok(result.served['/index.audio.worklet.js']);
    assert.ok(result.served['/index.audio.position.worklet.js']);
    assert.equal(result.pictures[2].hash, result.pictures[4].hash);
    assert.notEqual(result.pictures[2].hash, result.pictures[5].hash);
    await assert.rejects(click('positive', ['400,225']), /fresh frame/);
    const missed = await click('negative', ['40,50']);
    assert.equal(missed.verdict, 'inconclusive');
    assert.equal(missed.actions[0].changed, false);
    const recovery = await web(process.env.GODOT_WEB_LAB, { frames: join(dir, 'recovery'),
      playwright: process.env.GODOT_PLAYWRIGHT, click: ['40,50,same', '400,225', '400,225'],
      'expect-pack': result.served['/index.pck'] });
    assert.equal(recovery.verdict, 'captured');
    assert.equal(recovery.packMatched, true);
    assert.deepEqual(recovery.actions.map(a => a.changed), [false, true, true]);
  });
