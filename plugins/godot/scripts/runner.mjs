import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { digest, requireThat, snapshot, version } from './project.mjs';
import { judge } from './verdict.mjs';
import { timingWindow } from './timing.mjs';

const limit = 8 * 1024 * 1024;
const probe = [
  'extends SceneTree',
  'func _initialize():',
  '    var home := OS.get_environment("GODOT_TEST_HOME") + "/"',
  '    if OS.get_user_data_dir().simplify_path().begins_with(home):',
  '        print("DISPOSABLE HOME")',
  '        quit(0)',
  '    else:',
  '        printerr("ERROR: user data outside the temporary home")',
  '        quit(2)',
].join('\n');

function run(cwd, home, phase, args, seconds, marker, trace, scripts, timing) {
  const log = join(home, phase + '.log');
  const call = spawnSync('godot', ['--headless', '--log-file', log, ...args], {
    cwd, encoding: 'utf8', timeout: seconds * 1000, maxBuffer: limit, killSignal: 'SIGKILL',
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: home, XDG_CONFIG_HOME: home,
      XDG_DATA_HOME: home, XDG_CACHE_HOME: home, GODOT_TEST_HOME: home, GODOT_AI_DISABLE_TELEMETRY: 'true',
      GODOT_REHEARSAL_PASS: phase, LANG: 'en_US.UTF-8' },
  });
  const oversized = existsSync(log) && statSync(log).size > limit;
  const output = [call.stdout, call.stderr, !oversized && existsSync(log) ? readFileSync(log, 'utf8') : ''].join('\n');
  if (trace) process.stderr.write(phase + '\n' + output);
  const result = judge({ exit: call.status, signal: call.signal, output, marker, scripts, startup: !marker,
    truncated: oversized || call.error?.code === 'ENOBUFS', timedOut: call.error?.code === 'ETIMEDOUT' });
  if (timing && phase === 'play' && result.verdict === 'passed') {
    const report = timingWindow(call.stdout, timing);
    if (report.timing) result.timing = report.timing;
    if (report.reason) {
      result.verdict = report.reason === 'timing-window' ? 'failed' : 'incomplete';
      result.reasons.push(report.reason);
    }
  }
  return { phase, ...result };
}

export function rehearse(game, key, { preset, pack, archive, trace } = {}) {
  requireThat([preset, pack, archive].filter(Boolean).length <= 1, 'Choose one source for the PCK');
  if (preset) requireThat(/^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,80}$/.test(preset), 'Check the preset name');
  const engine = version();
  requireThat(engine, 'Godot is unavailable on PATH');
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), 'godot-run-'));
  try {
    const stage = join(scratch, 'game'), home = join(scratch, 'home'), blank = join(scratch, 'probe');
    const seat = join(scratch, 'seat');
    for (const folder of [stage, home, blank, seat]) mkdirSync(folder);
    const { spec, script, parent, runtimeHash, driverHash, inputs, groups, scripts } = snapshot(game, key, stage);
    const target = preset ? 'rebuilt-pack' : pack || archive ? 'existing-pack' : 'source';
    const test = { repo: game.profile.repo, scenario: key, target, engine, inputs, runtimeHash, driverHash,
      limit: spec.limit, timeout: spec.timeout, fps: spec.fps, preset, groups,
      argsHash: digest(JSON.stringify(spec.args ?? [])), ...(spec.reopen && { reopen: true }) };
    const phases = [];
    let bytes;
    const mark = (cwd, phase, args, marker) => {
      const step = run(cwd, home, phase, args, spec.timeout, marker, trace, scripts, spec.timing);
      phases.push(step);
      return step.verdict === 'passed';
    };
    const end = () => {
      const result = phases.at(-1);
      return { test, result, phases, bytes };
    };

    const pck = join(seat, 'test.pck');
    if (archive) {
      const helper = fileURLToPath(new URL('archive.py', import.meta.url));
      const extraction = spawnSync('python3', ['-I', '-B', helper, archive, pck],
        { encoding: 'utf8', timeout: spec.timeout * 1000, killSignal: 'SIGKILL' });
      if (extraction.status !== 0) {
        if (trace) process.stderr.write(extraction.stderr || 'Cannot run the archive reader\n');
        const message = extraction.stderr?.trim();
        const reason = ['missing-pack', 'ambiguous-pack', 'invalid-pack', 'unsafe-member',
          'changed-input', 'unsupported-pack'].includes(message) ? message : 'archive-unreadable';
        phases.push({ phase: 'archive', verdict: 'failed', reasons: [reason], exit: extraction.status, complete: false });
        return end();
      }
      const { packHash, archiveHash } = JSON.parse(extraction.stdout);
      Object.assign(test, { packHash, archiveHash, sourceOfPack: 'unknown' });
    }
    // Verify this host redirects user:// before loading any game or editor add-on.
    writeFileSync(join(blank, 'project.godot'), 'config_version=5\n[application]\nconfig/name="Run probe"\n');
    writeFileSync(join(blank, 'check.gd'), probe);
    if (!mark(blank, 'isolation', ['--script', 'check.gd'], 'DISPOSABLE HOME')) return end();
    if (!pack && !archive && !mark(stage, 'import', ['--import'])) return end();

    if (preset) {
      if (!mark(stage, 'export', ['--export-pack', preset, pck])) return end();
      if (!existsSync(pck) || !statSync(pck).size) {
        phases.push({ phase: 'artifact', verdict: 'incomplete', reasons: ['missing-artifact'], exit: null, complete: false });
        return end();
      }
      bytes = readFileSync(pck);
      test.packHash = digest(bytes);
    } else if (pack) {
      requireThat(statSync(pack).isFile() && statSync(pack).size > 0, 'Expected a nonempty PCK');
      const copy = readFileSync(pack);
      writeFileSync(pck, copy, { flag: 'wx' });
      test.packHash = digest(copy);
      test.sourceOfPack = 'unknown';
    }
    const driver = join(seat, 'driver.gd');
    scripts.set(driver, 'driver');
    let external = script;
    if (parent) {
      const path = join(seat, 'parent.gd');
      scripts.set(path, 'base');
      writeFileSync(path, parent);
      external = 'extends ' + JSON.stringify(path) + script.slice(script.indexOf('\n'));
    }
    writeFileSync(driver, external);
    const args = target === 'source' ? ['--path', stage] : ['--main-pack', pck];
    if (spec.fps) args.push('--fixed-fps', String(spec.fps));
    args.push('--script', driver, '--quit-after', String(spec.limit), '--', ...(spec.args || []));
    const cwd = target === 'source' ? stage : seat;
    // Only the paired process gets this disposable home. No real save is imported.
    if (mark(cwd, 'play', args, spec.completion) && spec.reopen) {
      mark(cwd, 'reopen', args, spec.reopen);
    }
    return end();
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
