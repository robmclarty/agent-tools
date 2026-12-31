import { readProject, requireThat, version } from './project.mjs';
import { rehearse } from './runner.mjs';
import { history, index, localSignal, recordRun, savePack } from './memory.mjs';
import { observe } from './observer.mjs';
import { timingDrift } from './timing.mjs';

// A successful rehearsal remains useful after a concurrent edit. It just
// cannot certify that edit, another engine or a different pair of attempts.
export function paired(source, pack, current) {
  if (source.result.verdict !== 'passed') return 'source-failed';
  if (pack && pack.result.verdict !== 'passed') return 'pack-failed';
  if (!pack || !current || current.lastRun !== source.run || current.lastPack?.run !== pack.run ||
    current.source !== 'passed' || current.lastPack.verdict !== 'passed' || current.lastPack.source !== 'matched' ||
    current.inputs !== source.inputs || current.inputs !== pack.inputs || !current.lastPack.digest ||
    current.lastPack.digest !== pack.digest) return 'unverified';
  if (timingDrift(source.result.timing, pack.result.timing)) return 'timing-drift';
  return 'passed';
}

export function verify(game, dir, tool, name, options) {
  const { preset, all, trace } = options;
  const { profile } = game;
  requireThat(preset && !!name !== !!all && (all || Object.hasOwn(profile.scenarios, name)),
    'Use verify SCENARIO --preset NAME or verify --all --preset NAME');
  requireThat(/^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,80}$/.test(preset), 'Check the preset name');
  requireThat(profile.runtime.includes('export_presets.cfg'), 'Include export_presets.cfg in the runtime list');
  const names = all ? Object.keys(profile.scenarios) : [name];
  function current() {
    const fresh = readProject(game.root, options.profile);
    requireThat(fresh.profile?.repo === profile.repo, 'Game identity changed. Inspect the private receipts.');
    return observe(fresh, version(), history(dir), tool);
  }
  const execute = (key, build) => {
    const trial = rehearse(game, key, { trace, ...(build && { preset }) });
    trial.test.tool = tool;
    if (trial.bytes) savePack(dir, trial.test, trial.bytes);
    return { run: recordRun(dir, trial), inputs: trial.test.inputs, digest: trial.test.packHash,
      result: trial.result, phases: trial.phases.map(p => p.phase) };
  };
  const attempts = [];
  const initial = current();
  for (const key of names) {
    const target = initial.scenarios.find(s => s.name === key);
    if (!target?.inputs) {
      attempts.push({ name: key, reason: target?.changed.includes('check-script') ? 'recipe-drift' : 'missing-input' });
      continue;
    }
    const source = execute(key, false);
    let pack;
    if (source.result.verdict === 'passed') {
      const live = current().scenarios.find(s => s.name === key);
      if (live?.lastRun === source.run && live.source === 'passed' && live.inputs === target.inputs) {
        pack = execute(key, true);
      }
    }
    attempts.push({ name: key, source, pack, playerQuestion: profile.scenarios[key].question });
  }
  const observation = current();
  index(dir, history(dir), true);
  localSignal(dir, observation);
  const scenarios = attempts.map(row => ({ ...row, verdict: row.source
    ? paired(row.source, row.pack, observation.scenarios.find(s => s.name === row.name))
    : 'unverified' }));
  const sameSelection = !all || (names.length === observation.scenarios.length &&
    names.every(n => observation.scenarios.some(s => s.name === n)));
  const passed = sameSelection && scenarios.every(row => row.verdict === 'passed');
  return { schema: 'godot.verification/1', repo: profile.repo, scope: 'desktop-headless-source-and-preset-pack',
    preset, verdict: passed ? 'passed' : 'attention', sameSelection, scenarios, observation };
}
