// A separate opt-in probe. Neither a profile nor a data archive can select a program.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, createReadStream, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { digest, requireThat } from './project.mjs';
import { judge } from './verdict.mjs';

const maxBuffer = 1024 * 1024;

async function fingerprint(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

function count(value, name, max) {
  requireThat(typeof value === 'string' && /^[1-9]\d{0,6}$/.test(value) &&
    Number(value) <= max, 'Use --' + name + ' with an integer from 1 to ' + max);
  return Number(value);
}

export async function native(executable, args) {
  const { marker, arg = [], trace } = args;
  const limit = count(args.limit ?? '3600', 'limit', 5000000);
  const timeout = count(args.timeout ?? '90', 'timeout', 1800);
  const line = s => typeof s === 'string' && s.length <= 1024 && !/[\0\r\n]/.test(s);
  requireThat(Array.isArray(marker) && marker.length && marker.length <= 64 &&
    marker.every(s => line(s) && s.trim()), 'Choose 1 to 64 single-line --marker values');
  requireThat(Array.isArray(arg) && arg.length <= 64 && arg.every(line), 'Check game arguments (--arg=VALUE)');
  requireThat(line(executable) && executable.includes('/'), 'Supply an explicit path to the trusted executable');
  const path = resolve(executable);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  requireThat(stat?.isFile() && stat.size && realpathSync(path) === path,
    'Choose a regular nonempty local executable without links');
  try { accessSync(path, constants.X_OK); }
  catch { throw Error('The selected file is not executable'); }
  const executableSha256 = await fingerprint(path);
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), 'godot-native-'));
  try {
    const home = join(scratch, 'home'), cwd = join(scratch, 'work'), log = join(scratch, 'engine.log');
    mkdirSync(home);
    mkdirSync(cwd);
    const call = spawnSync(path, ['--headless', '--log-file', log, '--fixed-fps', '60',
      '--quit-after', String(limit), '--', ...arg], {
      cwd, encoding: 'utf8', timeout: timeout * 1000, maxBuffer, killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { HOME: home, USERPROFILE: home, TMPDIR: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home,
        XDG_CACHE_HOME: home, LANG: 'en_US.UTF-8', PATH: '/usr/bin:/bin', GODOT_AI_DISABLE_TELEMETRY: 'true' },
    });

    // Release templates may omit the log. Inspect it after exit when present.
    const file = lstatSync(log, { throwIfNoEntry: false });
    const logRead = !!file?.isFile() && file.size <= maxBuffer;
    const output = [call.stdout, call.stderr, logRead ? readFileSync(log, 'utf8') : ''].join('\n');
    if (trace) process.stderr.write(output);
    const { reasons } = judge({ output, startup: true, exit: call.status, signal: call.signal,
      truncated: call.error?.code === 'ENOBUFS' || file?.size > maxBuffer,
      timedOut: call.error?.code === 'ETIMEDOUT' });
    if (file && !file.isFile()) reasons.push('invalid-log');
    if (call.error && !reasons.length) reasons.push('process');
    // A marker echoed in the engine log or a diagnostic cannot complete a launch.
    let matched = 0;
    for (const text of (call.stdout || '').split(/\r?\n/)) {
      if (text === marker[matched]) matched++;
    }
    const complete = matched === marker.length;
    if (!complete) reasons.push('no-completion');
    if (executableSha256 !== await fingerprint(path)) reasons.push('changed-input');
    return { schema: 'godot.native/1', scope: 'headless-executable', executableSha256,
      argsHash: digest(JSON.stringify(arg)), markersHash: digest(JSON.stringify(marker)),
      fps: 60, limit, timeout, verdict: reasons.length ? 'failed' : 'passed',
      exit: call.status, matched, expected: marker.length, complete, logRead, reasons };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
