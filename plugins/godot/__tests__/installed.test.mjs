import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { digest } from '../scripts/project.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));
const profile = { schema: 'godot.spirit/1', repo: 'test-game',
  runtime: ['project.godot', 'level', 'export_presets.cfg'],
  scenarios: { jump: { driver: 'test driver.gd', completion: 'DONE', timeout: 10, limit: 240 } } };
const fake = [
  '#!/usr/bin/env node',
  'const fs = require("node:fs"), path = require("node:path");',
  'const args = process.argv.slice(2);',
  'const arg = flag => args[args.indexOf(flag) + 1];',
  'if (args.includes("--version")) console.log("4.8.fake");',
  'else if (arg("--script") === "check.gd") console.log("DISPOSABLE HOME");',
  'else if (args.includes("--import")) {',
  '  if (fs.existsSync("test driver.gd") || fs.existsSync("unrelated")) process.exit(9);',
  '  fs.writeFileSync("import-temporary", "ok");',
  '} else if (args.includes("--export-pack")) fs.writeFileSync(args.at(-1), "GDPCsample");',
  'else {',
  '  if (args.includes("--main-pack") && (fs.existsSync("level") || !fs.existsSync(arg("--main-pack")))) process.exit(10);',
  '  if (process.env.HOME !== process.env.GODOT_TEST_HOME || !fs.existsSync(arg("--script"))) process.exit(11);',
  '  console.log("DONE");',
  '  if (fs.readFileSync(arg("--script"),"utf8").includes("shutdown failure"))',
  '    fs.writeFileSync(arg("--log-file"), "SCRIPT ERROR: private phrase\\n    at: _go ("+arg("--script")+":27)");',
  '}',
].join('\n');

function install(t) {
  const top = mkdtempSync(join(realpathSync(tmpdir()), 'two clients '));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const plugin = join(top, 'cached copy'), cwd = join(top, 'game home'), bin = join(top, 'tools');
  cpSync(source, plugin, { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(bin, 'godot'), fake, { mode: 0o700 });
  mkdirSync(join(cwd, '.spirit'), { recursive: true });
  mkdirSync(join(cwd, 'level'));
  const write = (name, data) => writeFileSync(join(cwd, name), data);
  write('project.godot', 'config_version=5\n');
  write('export_presets.cfg', '[preset.0]\n');
  write('level/x', '6');
  write('unrelated', 'private');
  write('test driver.gd', 'extends SceneTree');
  write('.spirit/godot.json', JSON.stringify(profile));
  const invoke = (args, expected = 0) => {
    const c = spawnSync(process.execPath, [join(plugin, 'scripts/godot.mjs'), ...args],
      { cwd, encoding: 'utf8', timeout: 25000, env: { ...process.env, TMPDIR: top,
        PATH: [bin, dirname(process.execPath), process.env.PATH].join(':') } });
    assert.equal(c.status, expected, c.stderr || c.stdout);
    return expected === 2 ? c.stderr : JSON.parse(c.stdout);
  };
  return { top, cwd, plugin, write, invoke };
}
test('both client manifests and all installed workflows resolve from outside the checkout', t => {
  const { cwd, plugin, invoke } = install(t);
  const manifest = client => JSON.parse(readFileSync(join(plugin, '.' + client + '-plugin/plugin.json')));
  assert.equal(manifest('codex').skills, './skills/');
  assert.equal(manifest('codex').version, manifest('claude').version);
  for (const name of ['setup', 'playtest', 'doctor', 'export', 'learn', 'capture']) {
    const dir = join(plugin, 'skills', name);
    const skill = readFileSync(join(dir, 'SKILL.md'), 'utf8');
    for (const [, href] of skill.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
      assert.ok(existsSync(join(dir, href)), href);
    }
  }
  assert.equal(invoke(['doctor']).observation.state, 'unknown');
  assert.ok(!existsSync(join(cwd, '.spirit/.local')));
  const comparison = invoke(['compare', '--cases', join(plugin, 'fixtures/rehearsals.json')]);
  assert.equal(comparison.disagreements, 0);
});

test('on-demand refresh rehearses stale inputs once, never loops on failure or edits the original', t => {
  const { cwd, write, invoke } = install(t);
  assert.equal(invoke(['spirit', '--refresh', 'jump']).observation.state, 'clear');
  assert.equal(existsSync(join(cwd, 'import-temporary')), false);
  assert.throws(() => readFileSync(join(cwd, 'import-temporary')));
  assert.match(invoke(['spirit', '--refresh', 'jump'], 2), /only for missing or stale/);
  write('level/untracked', '1');
  const outdated = invoke(['doctor']).observation.scenarios[0];
  assert.equal(outdated.source, 'stale');
  assert.deepEqual(outdated.changed, ['runtime/level']);
  assert.equal(invoke(['spirit', '--refresh', 'jump']).result.verdict, 'passed');
  write('test driver.gd', 'shutdown failure');
  const failed = invoke(['playtest', 'jump'], 1);
  assert.equal(failed.observation.state, 'attention');
  assert.deepEqual(failed.result.reasons, ['engine-error']);
  assert.deepEqual(failed.result.sites, [{ file: 'driver', line: 27 }]);
  assert.equal(invoke(['doctor']).observation.scenarios[0].sites[0].localPath, 'test driver.gd');
  const receipt = readFileSync(join(cwd, '.spirit/.local/history', failed.run + '.json'), 'utf8');
  assert.doesNotMatch(receipt, /private phrase|test driver\.gd|godot-run-/);
  assert.ok(!JSON.stringify(failed).includes('private phrase'));
  assert.match(invoke(['spirit', '--refresh', 'jump'], 2), /only for missing or stale/);
  assert.equal(invoke(['learn']).runs, 3);
  assert.equal(invoke(['learn']).proposals[0].scope, 'game');
  write('.spirit/.local/index.json', '{}');
  assert.equal(invoke(['doctor']).index, 'outdated');
  assert.equal(invoke(['spirit']).index, 'rebuilt');
  assert.equal(invoke(['spirit']).index, 'current');
  write('level/untracked', '2');
  const now = invoke(['doctor']).observation;
  assert.equal(now.state, 'attention');
  assert.equal(now.scenarios[0].source, 'stale');
  assert.equal(now.scenarios[0].lastVerdict, 'failed');
  assert.equal(now.scenarios[0].lastRun, failed.run);
  assert.equal(now.scenarios[0].lastInputs, failed.observation.scenarios[0].inputs);
  assert.notEqual(now.scenarios[0].inputs, now.scenarios[0].lastInputs);
  assert.ok(!now.scenarios[0].sites[0].localPath);
});
test('when a driver disappears doctor names the gap, but cannot rehearse or clear it', t => {
  const { write, invoke } = install(t);
  const past = invoke(['playtest', 'jump']);
  const packed = invoke(['export', 'jump', '--preset', 'Web']);
  const next = structuredClone(profile);
  next.scenarios.jump.driver = 'missing.gd';
  write('.spirit/godot.json', JSON.stringify(next));
  const { observation } = invoke(['doctor']);
  assert.equal(observation.state, 'attention');
  assert.equal(observation.scenarios[0].source, 'missing-input');
  assert.equal(observation.scenarios[0].lastVerdict, 'passed');
  assert.equal(observation.scenarios[0].lastRun, past.run);
  assert.equal(observation.scenarios[0].lastPack.run, packed.run);
  assert.equal(observation.scenarios[0].lastPack.source, 'stale');
  assert.deepEqual(observation.scenarios[0].changed, ['driver']);
  assert.match(invoke(['spirit', '--refresh', 'jump'], 2), /only for missing or stale/);
  assert.equal(invoke(['learn']).runs, 2);
});
test('packaged probes are separate from source and never acquire invented provenance', t => {
  const { invoke, cwd, write } = install(t);
  const built = invoke(['export', 'jump', '--preset', 'Web']);
  const last = built.observation.scenarios[0].lastPack;
  assert.equal(last.source, 'matched');
  assert.equal(built.observation.state, 'unknown');
  assert.equal(digest(readFileSync(built.artifact)), last.digest);
  const copy = invoke(['export', 'jump', '--pack', built.artifact]).observation.scenarios[0].lastPack;
  assert.equal(copy.identicalBuild, built.run);
  assert.equal(copy.source, 'unknown');
  write('level/x', 'changed');
  assert.ok(!invoke(['doctor']).observation.scenarios[0].lastPack.identicalBuild);
  invoke(['export', 'jump', '--preset', 'Web']);
  write('level/x', 'changed again');
  assert.equal(invoke(['doctor']).observation.scenarios[0].lastPack.source, 'stale');
  assert.equal(invoke(['export', 'jump', '--pack', built.artifact]).observation.scenarios[0].lastPack.source, 'unknown');
  symlinkSync(join(cwd, 'unrelated'), join(cwd, 'level/leak'));
  assert.match(invoke(['playtest', 'jump'], 2), /links/);
});
test('archive probe ignores Finder sidecars, refuses ambiguous, unsafe and invalid packs', t => {
  const { top, invoke } = install(t);
  const archive = join(top, 'release.zip');
  const zip = rows => execFileSync('python3', ['-I', '-B', '-c', [
    'import json,sys,zipfile',
    'with zipfile.ZipFile(sys.argv[1],"w") as z:',
    '    for path,content in json.loads(sys.argv[2]):',
    '        z.writestr(path,content)',
  ].join('\n'), archive, JSON.stringify(rows)]);
  const probe = code => invoke(['export', 'jump', '--archive', archive], code);
  const game = ['Game.app/data.pck', 'GDPCsample'];
  zip([game, ['__MACOSX/Game.app/._data.pck', 'Finder metadata'], ['other.txt', 'not extracted']]);
  const standalone = join(top, 'plain.pck');
  writeFileSync(standalone, 'GDPCsample');
  const direct = invoke(['export', 'jump', '--pack', standalone]);
  const summary = probe(0);
  assert.equal(summary.observation.scenarios[0].lastPack.digest, digest('GDPCsample'));
  assert.equal(invoke(['learn']).archiveComparisons[0].baseline, direct.run);
  const changed = structuredClone(profile);
  changed.scenarios.jump.args = ['--test'];
  writeFileSync(join(top, 'game home/.spirit/godot.json'), JSON.stringify(changed));
  probe(0);
  assert.equal(invoke(['learn']).archiveComparisons.length, 1);
  for (const [files, reason] of [
    [[game, ['two.pck', 'GDPCother']], 'ambiguous-pack'],
    [[['../../outside.pck', 'GDPC']], 'unsafe-member'],
    [[['bogus.pck', 'junk']], 'invalid-pack'],
    [[['readme.txt', 'none']], 'missing-pack'],
  ]) {
    zip(files);
    const failed = probe(1);
    assert.deepEqual(failed.result.reasons, [reason]);
    const attempt = failed.observation.scenarios[0].lastPack;
    assert.equal(attempt.verdict, 'failed');
    assert.equal(attempt.run, failed.run);
    assert.equal(attempt.phase, 'archive');
    assert.ok(!attempt.digest);
  }
  assert.equal(existsSync(join(top, 'outside.pck')), false);
});
test('a mistyped state location cannot erase an unrelated index or read another project as its own', t => {
  const { top, invoke, write } = install(t);
  const folder = join(top, 'other');
  mkdirSync(folder);
  writeFileSync(join(folder, 'index.json'), '{"unrelated":true}');
  assert.match(invoke(['learn', '--state', folder, '--repair'], 2), /Unrelated state/);
  assert.equal(readFileSync(join(folder, 'index.json'), 'utf8'), '{"unrelated":true}');
  invoke(['playtest', 'jump']);
  write('.spirit/godot.json', JSON.stringify({ ...profile, repo: 'different' }));
  assert.match(invoke(['spirit'], 2), /separate private state/);
});

test('verify binds source and pack to one scenario and never reuses a previous success', t => {
  const { write, invoke } = install(t);
  const args = ['verify', 'jump', '--preset', 'Web'];
  const check = invoke(args);
  assert.equal(check.verdict, 'passed');
  assert.equal(check.scenarios[0].source.inputs, check.scenarios[0].pack.inputs);
  assert.equal(check.scenarios[0].pack.digest, digest('GDPCsample'));
  const stale = check.scenarios[0].pack.run;
  write('test driver.gd', 'extends SceneTree\n# shutdown failure');
  const failed = invoke(args, 1);
  assert.equal(failed.verdict, 'attention');
  assert.equal(failed.scenarios[0].verdict, 'source-failed');
  assert.equal(failed.scenarios[0].pack, undefined);
  assert.equal(failed.observation.scenarios[0].lastPack.run, stale);
  assert.equal(invoke(['learn']).runs, 3);
  invoke(['verify', 'jump', '--all', '--preset', 'Web'], 2);
  invoke(['verify', 'jump'], 2);
  invoke(['verify', '--all', '--preset', 'Web', '--pack', 'extra'], 2);
});

test('a partial batch keeps the missing scenario and cannot pass', t => {
  const { invoke, write } = install(t);
  const changed = structuredClone(profile);
  changed.scenarios.fly = { ...profile.scenarios.jump, driver: 'absent.gd' };
  write('.spirit/godot.json', JSON.stringify(changed));
  const result = invoke(['verify', '--all', '--preset', 'Web'], 1);
  assert.equal(result.verdict, 'attention');
  assert.deepEqual(result.scenarios.map(s => s.verdict), ['passed', 'unverified']);
  assert.equal(result.scenarios[1].reason, 'missing-input');
  const single = invoke(['verify', 'jump', '--preset', 'Web']);
  assert.equal(single.verdict, 'passed');
  assert.equal(single.scenarios.length, 1);
});

test('a missing reopen marker cannot pass even with successful exits and a completed first session', t => {
  const { invoke, write } = install(t);
  const changed = structuredClone(profile);
  changed.scenarios.jump.reopen = 'DONE';
  write('.spirit/godot.json', JSON.stringify(changed));
  invoke(['playtest', 'jump'], 2);
  changed.scenarios.jump.reopen = 'RESTORED';
  write('.spirit/godot.json', JSON.stringify(changed));
  const attempt = invoke(['playtest', 'jump'], 1);
  assert.equal(attempt.result.verdict, 'incomplete');
  assert.equal(attempt.result.phase, 'reopen');
  assert.equal(attempt.phases.at(-2).verdict, 'passed');
  assert.ok(attempt.result.reasons.includes('no-completion'));
});
