import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync,
  rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { paired } from '../scripts/verify.mjs';

const cli = fileURLToPath(new URL('../scripts/godot.mjs', import.meta.url));
const init = ['init', 'camp', '--include', 'world'];

function fixture(t) {
  const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'camp test '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'world'));
  writeFileSync(join(cwd, 'project.godot'), 'config_version=5\n[application]\nconfig/name="Camp"\nrun/main_scene="res://world/camp.tscn"\n');
  writeFileSync(join(cwd, 'world/camp.tscn'), '[gd_scene format=3]\n\n[node name="Test" type="Node"]\n');
  const call = (args, status = 0) => {
    const step = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 120000 });
    assert.equal(step.status, status, step.stderr || step.stdout);
    return status === 2 ? step.stderr : JSON.parse(step.stdout);
  };
  return { cwd, call, folder: join(cwd, '.spirit') };
}

test('preview never writes and the installed starter ignores its store and refuses an existing profile', t => {
  const { call, folder } = fixture(t);
  const proposed = call(init);
  assert.equal(proposed.written, false);
  assert.deepEqual(proposed.profile.runtime, ['project.godot', 'world']);
  assert.equal(existsSync(folder), false);
  const written = call([...init, '--write']);
  assert.equal(written.written, true);
  assert.deepEqual(readdirSync(folder).sort(), ['.gdignore', '.gitignore', 'boot.gd', 'godot.json']);
  assert.equal(readFileSync(join(folder, '.gitignore'), 'utf8'), '.local/\n');
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'godot.json'))), proposed.profile);
  writeFileSync(join(folder, 'boot.gd'), 'owned');
  assert.match(call([...init, '--write'], 2), /already exists/);
  assert.equal(readFileSync(join(folder, 'boot.gd'), 'utf8'), 'owned');
});

test('the optional input helper is previewed, copied once and kept outside the runtime list', t => {
  const { call, folder } = fixture(t);
  const preview = call([...init, '--controls']);
  assert.ok(preview.files.includes('controls.gd'));
  assert.ok(!existsSync(folder));
  const written = call([...init, '--controls', '--write']);
  assert.deepEqual(written.profile.runtime, ['project.godot', 'world']);
  assert.deepEqual(written.profile, preview.profile);
  assert.equal(readFileSync(join(folder, 'controls.gd'), 'utf8'),
    readFileSync(new URL('../examples/skiplight/.spirit/controls.gd', import.meta.url), 'utf8'));
  assert.match(call([...init, '--controls', '--write'], 2), /already exists/);
});

test('setup refuses missing inputs, links, path escapes, extra state and mixed game names', t => {
  const { cwd, call, folder } = fixture(t);
  symlinkSync(join(cwd, 'world'), join(cwd, 'alias'));
  for (const args of [['init', 'camp'], ['init', '../camp', '--include', 'world'],
    ['init', 'camp', '--include', '../world'], ['init', 'camp', '--include', 'alias'],
    [...init, '--include', 'world/camp.tscn'], [...init, '--state', 'other']]) {
    call([...args, '--write'], 2);
    assert.equal(existsSync(folder), false);
  }
  symlinkSync(join(cwd, 'world'), folder);
  call([...init, '--write'], 2);
  assert.deepEqual(readdirSync(join(cwd, 'world')), ['camp.tscn']);
});

test('literal recipes reject drift before a run without executing or disclosing shell text', t => {
  const { cwd, call, folder } = fixture(t);
  const { profile } = call([...init, '--write']);
  const spec = profile.scenarios.boot;
  Object.assign(spec, { checkScript: 'check.sh', fps: 60, args: ['--test', '--short-fixture'] });
  profile.runtime.push('export_presets.cfg');
  writeFileSync(join(cwd, 'export_presets.cfg'), '');
  writeFileSync(join(folder, 'godot.json'), JSON.stringify(profile));
  const file = join(cwd, 'check.sh');
  const line = 'run_godot --fixed-fps 60 --script ' + spec.driver + ' --quit-after ' + spec.limit +
    ' -- --test --short-fixture';
  const report = () => call(['doctor']).observation.scenarios[0];
  assert.deepEqual(report().changed, ['check-script']);
  writeFileSync(file, 'touch private-canary\n  ' + line.replace(' ', '\t') + '\r\n');
  assert.equal(report().source, 'unmeasured');
  for (const text of [line.replace(' --short-fixture', ''), line.replace('60', '30'),
    line.replace('--test', '$(touch private-canary)'), line + '\n' + line, '# ' + line]) {
    writeFileSync(file, text);
    const check = report();
    assert.equal(check.source, 'missing-input');
    assert.deepEqual(check.changed, ['check-script']);
    assert.ok(!JSON.stringify(check).includes('private-canary'));
  }
  const result = call(['verify', '--all', '--preset', 'Web'], 1);
  assert.equal(result.scenarios[0].reason, 'recipe-drift');
  assert.equal(result.scenarios[0].source, undefined);
  assert.match(call(['playtest', 'boot'], 2), /literal run_godot/);
  assert.ok(!existsSync(join(cwd, 'private-canary')));
});

test('a different hash or newer attempt invalidates verification even after two successful processes', () => {
  const source = { result: { verdict: 'passed' }, run: 'a', inputs: 'i' };
  const pack = { ...source, run: 'b', digest: 'p' };
  const current = { inputs: 'i', source: 'passed', lastRun: 'a',
    lastPack: { run: 'b', verdict: 'passed', source: 'matched', digest: 'p' } };
  assert.equal(paired(source, pack, current), 'passed');
  for (const changed of [{ source: 'stale' }, { lastRun: 'other' }, { inputs: 'changed' },
    { lastPack: { ...current.lastPack, source: 'unknown' } }, { lastPack: { ...current.lastPack, digest: 'other' } }]) {
    assert.equal(paired(source, pack, { ...current, ...changed }), 'unverified');
  }
  assert.equal(paired(source, { ...pack, inputs: 'other' }, current), 'unverified');
  assert.equal(paired(source, { ...pack, result: { verdict: 'incomplete' } }, current), 'pack-failed');
});

test('real Godot boots the generated starter, migrates a disposable save and reloads it only on a fresh launch',
  { skip: process.env.GODOT_REAL !== '1', timeout: 210000 }, t => {
    const { cwd, call, folder } = fixture(t);
    const prepared = call([...init, '--write']);
    assert.equal(call(['playtest', 'boot']).result.verdict, 'passed');
    const profile = prepared.profile;
    profile.scenarios.restore = { ...profile.scenarios.boot, driver: 'resume.gd',
      completion: 'SAVED V1', reopen: 'CHECKED V2' };
    writeFileSync(join(folder, 'godot.json'), JSON.stringify(profile));
    writeFileSync(join(cwd, 'resume.gd'), [
      'extends SceneTree', 'func _initialize() -> void:',
      '    var path := "user://camp-v1.json"',
      '    if OS.get_environment("GODOT_REHEARSAL_PASS") == "play":',
      '        if FileAccess.file_exists(path):', '            quit(1)', '            return',
      '        var slot := FileAccess.open(path, FileAccess.WRITE)',
      '        slot.store_string(JSON.stringify({"v": 1, "score": 7}))',
      '        slot.close()', '        print("SAVED V1")',
      '    else:',
      '        var old: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(path))',
      '        var next := {"v": 2, "best": old["score"]}',
      '        if old["v"] == 1 and next["best"] == 7:', '            print("CHECKED V2")',
      '    quit()', '',
    ].join('\n'));
    for (let i = 0; i < 2; i++) {
      const attempt = call(['playtest', 'restore']);
      assert.equal(attempt.result.phase, 'reopen');
      assert.equal(attempt.result.verdict, 'passed');
      assert.deepEqual(attempt.phases.map(p => p.phase), ['isolation', 'import', 'play', 'reopen']);
    }
    assert.equal(existsSync(join(cwd, '.godot')), false);
  });

test('injected key and joypad events exercise a miss, recovery and persisted outcome from source and a Web pack',
  { skip: process.env.GODOT_REAL !== '1', timeout: 240000 }, t => {
    const { cwd, call, folder } = fixture(t);
    const write = (file, text) => writeFileSync(join(cwd, file), text.join('\n') + '\n');
    write('export_presets.cfg', [
      '[preset.0]', 'name="Web"', 'platform="Web"', 'runnable=true', 'export_filter="scenes"',
      'export_files=PackedStringArray("res://world/camp.tscn")', 'include_filter=""', 'exclude_filter="tests/*,.spirit/*"',
      'export_path="build/index.html"', '', '[preset.0.options]', 'variant/thread_support=false',
    ]);
    write('world/camp.tscn', [
      '[gd_scene load_steps=2 format=3]', '[ext_resource type="Script" path="res://world/camp.gd" id="1"]',
      '[node name="Camp" type="Label"]', 'script = ExtResource("1")',
    ]);
    const game = [
      'extends Label', 'const SAVE := "user://camp.cfg"', 'var saved := ConfigFile.new()',
      'func _ready() -> void:', '    if FileAccess.file_exists(SAVE):', '        saved.load(SAVE)',
      '    text = saved.get_value("route", "camp", "Fork")',
      'func _input(event: InputEvent) -> void:',
      '    if event is InputEventKey and event.pressed and event.keycode == KEY_LEFT:',
      '        text = "Bridge out"',
      '    if text == "Bridge out" and event is InputEventJoypadButton and event.pressed and event.button_index == JOY_BUTTON_A:',
      '        text = "Fork"',
      '    if text == "Fork" and event is InputEventKey and event.pressed and event.keycode == KEY_RIGHT:',
      '        text = "Camp"', '        saved.set_value("route", "camp", text)', '        saved.save(SAVE)',
    ];
    write('world/camp.gd', game);
    const { profile } = call([...init, '--include', 'export_presets.cfg', '--write']);
    profile.scenarios.return = { ...profile.scenarios.boot, driver: '.spirit/ride.gd',
      completion: 'REACHED CAMP', reopen: 'CAMP RESTORED', question: 'How did you know it was safe to leave?' };
    writeFileSync(join(folder, 'godot.json'), JSON.stringify(profile));
    write('.spirit/ride.gd', [
      'extends SceneTree', 'func _initialize() -> void:', '    visit.call_deferred()',
      'func press(event: InputEvent) -> void:', '    for down in [true, false]:',
      '        event.pressed = down', '        Input.parse_input_event(event)',
      '        Input.flush_buffered_events()', '        await process_frame',
      'func visit() -> void:', '    var game := load("res://world/camp.tscn").instantiate() as Label',
      '    root.add_child(game)', '    current_scene = game', '    await process_frame',
      '    if OS.get_environment("GODOT_REHEARSAL_PASS") == "reopen":',
      '        if game.text == "Camp":', '            print("CAMP RESTORED")',
      '        else:', '            printerr("FAIL: lost the route")', '        quit()', '        return',
      '    var key := InputEventKey.new()', '    var button := InputEventJoypadButton.new()',
      '    var states := [game.text]', '    key.keycode = KEY_LEFT', '    await press(key)',
      '    states.append(game.text)', '    button.button_index = JOY_BUTTON_A', '    await press(button)',
      '    states.append(game.text)', '    key.keycode = KEY_RIGHT', '    await press(key)',
      '    states.append(game.text)', '    if states == ["Fork", "Bridge out", "Fork", "Camp"]:',
      '        print("REACHED CAMP")', '    else:', '        printerr("FAIL: wrong transition")', '    quit()',
    ]);
    const verify = ['verify', 'return', '--preset', 'Web'];
    // Intentionally persist the wrong result without changing the visible label.
    write('world/camp.gd', game.map(line => line.replace('"camp", text)', '"camp", "Fork")')));
    const broken = call(verify, 1).scenarios[0];
    assert.equal(broken.verdict, 'source-failed');
    assert.equal(broken.source.result.phase, 'reopen');
    assert.equal(broken.source.result.exit, 0);
    assert.ok(broken.source.result.reasons.includes('assertion'));
    assert.equal(broken.pack, undefined);
    write('world/camp.gd', game);
    const restored = call(verify).scenarios[0];
    assert.equal(restored.verdict, 'passed');
    assert.equal(restored.source.result.phase, 'reopen');
    assert.equal(restored.pack.result.phase, 'reopen');
    assert.notEqual(restored.source.run, broken.source.run);
    assert.equal(existsSync(join(cwd, '.godot')), false);
  });
