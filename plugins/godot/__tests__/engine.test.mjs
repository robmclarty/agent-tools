// Explicit opt-in. Real Godot may need host resources unavailable in a sandbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../scripts/godot.mjs', import.meta.url));

test('Godot reports an assertion helper and its caller without keeping private text',
  { skip: process.env.GODOT_REAL !== '1' }, t => {
    const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'private game '));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    writeFileSync(join(cwd, 'project.godot'), 'config_version=5\n[application]\nconfig/name="Fixture"\n');
    writeFileSync(join(cwd, 'profile.json'), JSON.stringify({
      schema: 'godot.spirit/1', repo: 'fixture', runtime: ['project.godot'],
      scenarios: { touch: { driver: 'test touch.gd', completion: 'DONE errors=0', timeout: 40, limit: 400 } },
    }));
    const script = join(cwd, 'test touch.gd');
    const steps = [
      'extends SceneTree', 'func _initialize():', '    check_input()', '    print("DONE errors=1")',
      '    quit(1)', 'func check_input():', '    push_error("private fixture message")',
    ];
    writeFileSync(script, steps.join('\n') + '\n');
    const invoke = (args, code) => {
      const run = spawnSync(process.execPath,
        [cli, ...args, '--profile', 'profile.json', '--state', 'data'], { cwd, encoding: 'utf8', timeout: 150000 });
      assert.equal(run.status, code, run.stderr || run.stdout);
      return JSON.parse(run.stdout);
    };
    const failed = invoke(['playtest', 'touch'], 1);
    assert.equal(failed.result.phase, 'play');
    assert.deepEqual(failed.result.sites, [{ file: 'driver', line: 7 }, { file: 'driver', line: 3 }]);
    const receipt = readFileSync(join(cwd, 'data/history', failed.run + '.json'), 'utf8');
    assert.doesNotMatch(receipt, /private fixture|private game|test touch\.gd|godot-run-/);
    assert.equal(invoke(['doctor'], 0).observation.scenarios[0].sites[0].localPath, 'test touch.gd');
    writeFileSync(script, 'extends SceneTree\nfunc _initialize():\n    print("DONE errors=0")\n    quit()\n');
    const changed = invoke(['doctor'], 0).observation.scenarios[0];
    assert.equal(changed.source, 'stale');
    assert.ok(!changed.sites[0].localPath);
    assert.equal(invoke(['playtest', 'touch'], 0).result.verdict, 'passed');
    // A later game in a series can keep its own save slot below the same
    // application folder. Verify the loaded project, including a real write.
    writeFileSync(join(cwd, 'project.godot'), [
      'config_version=5', '[application]', 'config/name="Fixture"',
      'config/use_custom_user_dir=true', 'config/custom_user_dir_name="Fixture Series/New chapter"', '',
    ].join('\n'));
    writeFileSync(script, [
      'extends SceneTree', 'func _initialize():',
      '    var home := OS.get_environment("GODOT_TEST_HOME") + "/"',
      '    var folder := ProjectSettings.globalize_path("user://").simplify_path().trim_suffix("/")',
      '    if not folder.begins_with(home) or not folder.ends_with("/Fixture Series/New chapter"):',
      '        push_error("Wrong home for the custom slot")', '        quit(1)', '        return',
      '    if FileAccess.file_exists("user://probe.save"):',
      '        push_error("A previous save escaped its rehearsal")', '        quit(1)', '        return',
      '    var save := FileAccess.open("user://probe.save", FileAccess.WRITE)',
      '    save.store_string("test")', '    save.close()',
      '    if FileAccess.get_file_as_string("user://probe.save") == "test":',
      '        print("DONE errors=0")', '    quit()', '',
    ].join('\n'));
    for (let i = 0; i < 2; i++) assert.equal(invoke(['playtest', 'touch'], 0).result.verdict, 'passed');
  });
