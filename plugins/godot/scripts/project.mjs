import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { validTiming } from './timing.mjs';

export const digest = data => createHash('sha256').update(data).digest('hex');
export function requireThat(test, message) {
  if (!test) throw Error(message);
}
export function json(file) {
  const stat = lstatSync(file);
  requireThat(stat.isFile() && stat.size <= 4 * 1024 ** 2, 'Expected a small, regular JSON file');
  return JSON.parse(readFileSync(file, 'utf8'));
}
export const id = name => typeof name === 'string' && /^[a-z][a-z0-9-]{0,62}$/.test(name);
const bounded = (value, max) => Number.isSafeInteger(value) && value > 0 && value <= max;
function relativeFile(root, name) {
  requireThat(typeof name === 'string' && name.length && !/[\\:\0\r\n]/.test(name)
    && name.split('/').every(p => p && p !== '.' && p !== '..' && !['.git', '.godot', '.local'].includes(p)),
    'Use a relative file or folder within the game');
  const file = join(root, name);
  requireThat(realpathSync(file) === file && !lstatSync(file).isSymbolicLink(), 'Input links are unsupported');
  return file;
}
export function readProject(where, config) {
  const root = realpathSync(where || '.');
  const project = readFileSync(relativeFile(root, 'project.godot'), 'utf8');
  const file = resolve(config || join(root, '.spirit/godot.json'));
  const profile = config || existsSync(file) ? json(file) : null;
  if (profile) {
    requireThat(profile.schema === 'godot.spirit/1' && id(profile.repo)
      && Array.isArray(profile.runtime) && profile.runtime.includes('project.godot')
      && profile.scenarios && typeof profile.scenarios === 'object' && !Array.isArray(profile.scenarios)
      && Object.keys(profile.scenarios).length > 0, 'Check the Godot spirit profile');
    for (const [key, s] of Object.entries(profile.scenarios)) {
      if (s && Object.hasOwn(s, 'timing')) {
        requireThat(validTiming(s.timing) && !('reopen' in s),
          'Use a separate timing scenario with hz, from, to and minTicks, up to 512 ticks and room for two misses');
      }
      requireThat(id(key) && s && typeof s.driver === 'string' && s.driver.endsWith('.gd')
        && typeof s.completion === 'string' && s.completion.trim() && !/[\n\r]/.test(s.completion)
        && (!('reopen' in s) || (typeof s.reopen === 'string' && s.reopen.trim() === s.reopen
          && s.reopen.length && !/[\n\r]/.test(s.reopen) && s.reopen !== s.completion.trim()))
        && (!('base' in s) || typeof s.base === 'string' && s.base.endsWith('.gd'))
        && (!('checkScript' in s) || typeof s.checkScript === 'string' && s.checkScript.endsWith('.sh'))
        && (!('question' in s) || typeof s.question === 'string')
        && bounded(s.limit, 5000000) && bounded(s.timeout, 1800)
        && (!('fps' in s) || bounded(s.fps, 1000))
        && Array.isArray(s.args ?? []) && (s.args ?? []).every(x => typeof x === 'string' && !x.includes('\0')),
        'Check driver, completion line, time limit and arguments for ' + key);
    }
  }
  return { root, project, profile };
}

// Include untracked inputs and portable relative names. Copy exactly the bytes we hash.
export function runtimeFiles(root, names, stage) {
  const runtime = new Map();
  function walk(name) {
    const file = relativeFile(root, name);
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      for (const part of readdirSync(file).sort()) {
        if (part === '.DS_Store') continue;
        walk(name + '/' + part);
      }
    } else {
      requireThat(stat.isFile() && !runtime.has(name), 'Only unique regular files can be staged');
      const bytes = readFileSync(file);
      runtime.set(name, digest(bytes));
      if (stage) {
        const target = join(stage, name);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, bytes, { flag: 'wx' });
      }
    }
  }
  for (const name of names) walk(name);
  return runtime;
}

// A narrow comparison with the game's own test recipe. Never source the file,
// evaluate shell syntax or copy shell text into an observation.
function checkRecipe(root, spec) {
  if (!spec.checkScript) return;
  let lines;
  try {
    const file = relativeFile(root, spec.checkScript);
    const stat = lstatSync(file);
    requireThat(stat.isFile() && stat.size <= 1024 ** 2, 'Expected a small, regular check script');
    lines = readFileSync(file, 'utf8').split(/\r?\n/);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    lines = [];
  }
  const expected = ['run_godot', ...(spec.fps ? ['--fixed-fps', String(spec.fps)] : []),
    '--script', spec.driver, '--quit-after', String(spec.limit), '--', ...(spec.args ?? [])];
  const matches = lines.map(line => line.trim().split(/[ \t]+/))
    .filter(row => row[0] === 'run_godot' && row.includes(spec.driver));
  if (matches.length !== 1 || matches[0].length !== expected.length ||
      !expected.every((token, i) => /^[a-zA-Z0-9_.=/-]+$/.test(token) && matches[0][i] === token)) {
    throw Object.assign(Error('Check the single literal run_godot recipe for this driver against its profile'),
      { code: 'RECIPE_DRIFT' });
  }
}

export function snapshot(game, key, stage) {
  const { root, profile } = game;
  requireThat(profile && Object.hasOwn(profile.scenarios, key), 'Choose a declared scenario from doctor');
  const spec = profile.scenarios[key];
  checkRecipe(root, spec);
  const runtime = runtimeFiles(root, profile.runtime, stage);
  const load = name => {
    const path = relativeFile(root, name);
    requireThat(lstatSync(path).isFile() && !runtime.has(name), 'Keep the external test driver out of the game');
    return readFileSync(path, 'utf8');
  };
  const script = load(spec.driver);
  let parent;
  if (spec.base) {
    const header = 'extends "res://' + spec.base + '"';
    requireThat(script.split(/\r?\n/, 1)[0] === header, 'Unexpected external driver parent');
    parent = load(spec.base);
  }
  const entries = [...runtime.entries()].sort(([a], [b]) => a < b ? -1 : 1);
  const runtimeHash = digest(JSON.stringify(entries));
  const groups = Object.fromEntries(profile.runtime.map(name => [name, digest(JSON.stringify(
    entries.filter(([path]) => name === path || path.startsWith(name + '/'))))]));
  const driverHash = digest(JSON.stringify([script, parent]));
  const inputs = digest(JSON.stringify([runtimeHash, driverHash, spec]));
  // Name a project script by the hash of its relative path, never by text
  // supplied in a stack trace. The doctor can resolve it in the current tree.
  const scripts = new Map(entries.filter(([path]) => path.endsWith('.gd'))
    .map(([path]) => ['res://' + path, digest(path)]));
  return { spec, script, parent, inputs, runtimeHash, driverHash, groups, scripts };
}
export function version() {
  const run = spawnSync('godot', ['--version'], { encoding: 'utf8', timeout: 15000 });
  return run.status === 0 ? run.stdout.trim() : null;
}
export function describe(game) {
  const { root, project, profile } = game;
  const field = name => project.split('\n').find(line => line.startsWith(name + '='))?.slice(name.length + 1).trim()
    .replace(/^"(.*)"$/, '$1');
  let checks = null;
  const filename = join(root, '.check/summary.json');
  if (existsSync(filename)) {
    const old = json(filename);
    checks = { historical: true, at: old.timestamp, executed: old.checks_run,
      skipped: old.checks?.filter(x => x.skipped || x.status === 'skipped').length };
  }
  const tools = ['blender', 'magick', 'ffmpeg', 'ffprobe', 'gdlint', 'gdformat', 'checkride'];
  return { root, name: field('config/name'), main: field('run/main_scene'),
    features: field('config/features'), engine: version(), checks,
    installedAddons: existsSync(join(root, 'addons')) ? readdirSync(join(root, 'addons')).sort() : [],
    onPath: tools.filter(tool => (process.env.PATH || '').split(':').some(dir => existsSync(join(dir, tool)))),
    repo: profile?.repo ?? null, scenarios: Object.keys(profile?.scenarios ?? {}),
    reopen: Object.keys(profile?.scenarios ?? {}).filter(key => !!profile.scenarios[key].reopen),
    next: profile ? 'Read observation.scenarios for the current source and latest attempts.' :
      'No profile. Use the project’s external profile and state if available, or preview init for a new game.' };
}
