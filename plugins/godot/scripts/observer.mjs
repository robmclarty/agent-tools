import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { snapshot } from './project.mjs';
import { timingDrift } from './timing.mjs';

// This describes just the named rehearsals. It is never a release or human-play verdict.
export function observe(game, engine, rows, tool, { local = false } = {}) {
  const { profile, root } = game;
  const head = existsSync(join(root, '.git')) ? spawnSync('git', ['--no-optional-locks', 'rev-parse', 'HEAD'], {
    cwd: root, encoding: 'utf8', timeout: 7000,
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  }).stdout?.trim() || null : null;
  const runs = rows.filter(e => e.type === 'run' && e.repo === profile.repo);
  const scenarios = Object.keys(profile.scenarios).map(name => {
    const relevant = runs.filter(e => e.test.scenario === name);
    const recent = relevant.filter(e => e.test.target === 'source').at(-1);
    const packaged = relevant.filter(e => ['existing-pack', 'rebuilt-pack'].includes(e.test.target)).at(-1);
    // Freshness and the attempted result answer different questions. A
    // concurrent edit must not erase a failure or assign it to the new files.
    const last = recent ? { lastRun: recent.key, observed: recent.at,
      lastVerdict: recent.result.verdict, lastInputs: recent.test.inputs } : {};
    const packed = packaged ? { run: packaged.key, digest: packaged.test.packHash,
      verdict: packaged.result.verdict, phase: packaged.result.phase,
      source: !packaged.test.packHash || packaged.test.target === 'existing-pack' ? 'unknown' : 'stale' } : null;
    let current;
    try { current = snapshot(game, name); } catch (error) {
      if (error.code === 'RECIPE_DRIFT') {
        return { name, source: 'missing-input', changed: ['check-script'], ...last, lastPack: packed };
      }
      if (error.code !== 'ENOENT') throw error;
      const spec = profile.scenarios[name];
      const absent = [spec.driver, spec.base].find(file => file && !existsSync(join(root, file)));
      return { name, source: 'missing-input', changed: [absent ? absent === spec.driver ? 'driver' : 'base' : 'runtime'],
        ...last, lastPack: packed };
    }
    const { inputs, groups, runtimeHash, driverHash, scripts, spec } = current;
    const changed = [];
    if (recent) {
      const prior = recent.test;
      if (prior.runtimeHash !== runtimeHash) {
        if (!prior.groups) changed.push('runtime');
        else {
          const keys = new Set([...Object.keys(groups), ...Object.keys(prior.groups)]);
          for (const path of keys) if (groups[path] !== prior.groups[path]) changed.push('runtime/' + path);
        }
      }
      if (prior.driverHash !== driverHash) changed.push('driver');
      if (prior.inputs !== inputs && !changed.length) changed.push('scenario');
      if (!engine || prior.engine !== engine) changed.push('engine');
      if (prior.tool !== tool) changed.push('runner');
    }
    const builtHere = event => event.test.target === 'rebuilt-pack' && event.test.inputs === inputs
      && engine && event.test.engine === engine && event.test.tool === tool;
    // Matching bytes demonstrate identity with a local build. They say nothing
    // about who published a supplied archive or what else was in it.
    const twin = packaged?.test.target === 'existing-pack' && packaged.test.packHash &&
      relevant.findLast(e => builtHere(e) && e.test.packHash === packaged.test.packHash);
    const locations = entry => {
      if (!entry?.result.sites?.length) return {};
      const sites = entry.result.sites;
      if (!local || entry.test.inputs !== inputs) return { sites };
      const names = new Map([...scripts].map(([path, key]) => [key, path]));
      names.set('driver', spec.driver);
      names.set('base', spec.base);
      return { sites: sites.map(s => ({ ...s, localPath: names.get(s.file) })) };
    };
    const drift = spec.timing && !changed.length && recent?.result.verdict === 'passed'
      && packaged?.result.verdict === 'passed' && builtHere(packaged)
      && timingDrift(recent.result.timing, packaged.result.timing);
    return { name, inputs, changed, source: !recent ? 'unmeasured' : changed.length ? 'stale' : recent.result.verdict,
      ...(drift && { timingDrift: true }),
      ...(local && recent?.result.timing && { lastTiming: recent.result.timing }),
      ...last, ...locations(recent),
      lastPack: packed ? { ...packed, ...locations(packaged),
        ...(twin && { identicalBuild: twin.key }),
        ...(packed.source === 'stale' && builtHere(packaged) && { source: 'matched' }) } : null };
  });
  const state = scenarios.some(s => s.timingDrift || s.source === 'missing-input' || ['failed', 'incomplete'].includes(s.lastVerdict)) ? 'attention' :
    scenarios.every(s => s.source === 'passed') ? 'clear' : 'unknown';
  return { schema: 'godot.observation/1', scope: 'headless-source-rehearsals', repo: profile.repo,
    head, engine, tool, state, scenarios };
}
