#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { describe, digest, json, readProject, requireThat, version } from './project.mjs';
import { rehearse } from './runner.mjs';
import { checkStore, decide, history, index, localSignal, note, recordRun, review, savePack } from './memory.mjs';
import { observe } from './observer.mjs';
import { replay } from './verdict.mjs';
import { setup } from './setup.mjs';
import { verify } from './verify.mjs';

const tool = digest(['godot', 'memory', 'observer', 'project', 'runner', 'timing', 'verdict', 'verify']
  .map(name => name + '.mjs').concat('archive.py')
  .map(name => readFileSync(new URL(name, import.meta.url), 'utf8')).join('\0'));
const help = [
  'node godot.mjs init REPO --include FILE_OR_DIR [--include ...] [--project DIR] [--controls] [--write]',
  'node godot.mjs verify (SCENARIO | --all) --preset NAME [--trace]',
  'node godot.mjs capture MOVIE [--expect-frames N] [--require-audio] [--require-motion] [--max-still-frames N] [--max-black-frames N]',
  'node godot.mjs native EXECUTABLE --marker LINE [--marker ...] [--arg=VALUE ...] [--limit N] [--timeout SEC] [--trace]',
  'node godot.mjs doctor [--project DIR] [--profile JSON] [--state DIR]',
  'node godot.mjs playtest SCENARIO [--trace]',
  'node godot.mjs export SCENARIO (--preset NAME | --pack FILE | --archive ZIP) [--trace]',
  'node godot.mjs spirit [--refresh SCENARIO]',
  'node godot.mjs learn [--also OTHER_STATE] [--repair]',
  'node godot.mjs note --run HASH --tag SLUG --kind tool|change|rethink --why TEXT',
  'node godot.mjs decide --proposal ID --fingerprint HASH --outcome defer|decline|tested|supersede --why TEXT',
  'node godot.mjs compare [--cases JSON]',
  'node godot.mjs web EXPORT_DIR --playwright MODULE --frames NEW_DIR --click X,Y[,same] [--expect-pack SHA256] [--viewport 800x450] [--trace]',
  'All project commands take --project, --profile and --state. Use --state with external profiles.',
].join('\n');

function main() {
  const options = {};
  for (const name of ['project', 'profile', 'state', 'preset', 'pack', 'archive', 'run', 'tag', 'kind', 'why',
    'proposal', 'fingerprint', 'outcome', 'cases', 'refresh', 'playwright', 'frames', 'viewport',
    'expect-pack', 'expect-frames', 'max-still-frames', 'max-black-frames', 'limit', 'timeout']) options[name] = { type: 'string' };
  for (const name of ['click', 'include', 'marker', 'arg']) options[name] = { type: 'string', multiple: true };
  for (const name of ['trace', 'repair', 'help', 'write', 'controls', 'all', 'require-audio', 'require-motion']) options[name] = { type: 'boolean' };
  options.also = { type: 'string', multiple: true, default: [] };
  const { values: args, positionals } = parseArgs({ options, allowPositionals: true });
  const [verb, selected] = positionals;
  if (!verb || args.help) return console.log(help);
  const emit = output => console.log(JSON.stringify(output, null, 2));
  const only = names => Object.keys(args).every(key => names.includes(key) || (key === 'also' && !args.also.length));
  if (verb === 'init') {
    requireThat(positionals.length === 2 && only(['project', 'include', 'controls', 'write']) && args.project !== '', help);
    return emit(setup(selected, args));
  }
  if (verb === 'capture') {
    requireThat(positionals.length === 2 && only(['expect-frames', 'require-audio', 'require-motion', 'max-still-frames', 'max-black-frames']), help);
    return import('./capture.mjs').then(async ({ capture }) => {
      const result = await capture(selected, args);
      if (result.verdict !== 'decoded') process.exitCode = 1;
      emit(result);
    });
  }
  if (verb === 'native') {
    requireThat(positionals.length === 2 && only(['marker', 'arg', 'limit', 'timeout', 'trace']), help);
    return import('./native.mjs').then(async ({ native }) => {
      const result = await native(selected, args);
      if (result.verdict !== 'passed') process.exitCode = 1;
      emit(result);
    });
  }
  if (verb === 'web') {
    requireThat(positionals.length === 2 && only(['playwright', 'frames', 'viewport', 'click', 'trace', 'expect-pack']), help);
    return import('./web.mjs').then(async ({ web }) => {
      const report = await web(selected, args);
      if (report.verdict !== 'captured') process.exitCode = 1;
      console.log(JSON.stringify(report, null, 2));
    });
  }
  const allowed = {
    doctor: [], spirit: ['refresh'], playtest: ['trace'], export: ['trace', 'pack', 'preset', 'archive'],
    verify: ['all', 'trace', 'preset'],
    learn: ['also', 'repair'], note: ['run', 'tag', 'kind', 'why'],
    decide: ['proposal', 'fingerprint', 'outcome', 'why', 'also'], compare: ['cases'],
  };
  const named = ['playtest', 'export'].includes(verb) || (verb === 'verify' && !args.all);
  requireThat(Object.hasOwn(allowed, verb) && positionals.length === (named ? 2 : 1), help);
  for (const [key, value] of Object.entries(args)) {
    if (key === 'also' && !value.length) continue;
    requireThat(allowed[verb].includes(key) || (verb !== 'compare' && ['project', 'profile', 'state'].includes(key)),
      'Unexpected option for ' + verb + ' --' + key);
    requireThat(value !== '', 'Empty argument ' + key);
  }
  const examples = new URL('../fixtures/rehearsals.json', import.meta.url);
  if (verb === 'compare') {
    const comparison = replay(json(args.cases || examples));
    if (comparison.disagreements) process.exitCode = 1;
    return emit(comparison);
  }
  requireThat(!args.profile || args.state || verb === 'doctor', 'Use a private --state folder with an external profile');
  const dir = resolve(args.state || resolve(args.project || '.', '.spirit/.local'));
  checkStore(dir);
  const rows = history(dir);
  if (['learn', 'note', 'decide'].includes(verb)) {
    const extra = args.also.map(other => {
      checkStore(resolve(other));
      const entries = history(resolve(other));
      requireThat(entries.length, 'An additional store is empty or missing');
      return entries;
    });
    let event;
    if (verb === 'note') event = note(dir, rows, args);
    if (verb === 'decide') event = decide(dir, [...rows, ...extra.flat()].sort((a, b) => a.at.localeCompare(b.at)), args);
    const current = event ? history(dir) : rows;
    const local = index(dir, current, !!(event || args.repair));
    const findings = review([current, ...extra]);
    const comparison = replay(json(examples));
    const open = findings.proposals.filter(item => ['open', 'reconsider'].includes(item.status));
    const dissent = findings.archiveComparisons.some(row => !row.sameVerdict);
    const module = { schema: 'godot.module/1', scope: 'godot', tool,
      state: comparison.disagreements || dissent || open.length ? 'attention' : findings.runs ? 'clear' : 'unknown',
      runs: findings.runs, cases: comparison.rows.length, disagreements: comparison.disagreements,
      open: open.map(item => ({ proposal: item.proposal, fingerprint: item.fingerprint })) };
    if (comparison.disagreements) process.exitCode = 1;
    if (args.repair && extra.length) localSignal(dir, module, 'module.json');
    return emit({ event, index: local.index, module, ...findings,
      localNotes: current.filter(row => row.type !== 'run') });
  }

  const game = readProject(args.project, args.profile);
  const profile = game.profile;
  if (profile) requireThat(rows.filter(r => r.type === 'run').every(row => row.repo === profile.repo),
    'Choose a separate private state folder for this game');
  if (verb === 'doctor') {
    const tools = describe(game);
    return emit({ ...tools, index: index(dir, rows).index,
      observation: profile ? observe(game, tools.engine, rows, tool, { local: true }) : null });
  }
  requireThat(profile, 'This project has no spirit profile. See the sample in the plugin guide.');
  if (verb === 'verify') {
    const report = verify(game, dir, tool, selected, args);
    if (report.verdict !== 'passed') process.exitCode = 1;
    return emit(report);
  }
  if (verb === 'export') requireThat([args.pack, args.preset, args.archive].filter(Boolean).length === 1,
    'Choose one --archive, --pack or --preset');
  const key = selected || args.refresh;
  let run, artifact, result, phases;
  if (args.refresh) {
    const check = observe(game, version(), rows, tool).scenarios.find(x => x.name === key);
    requireThat(check && ['unmeasured', 'stale'].includes(check.source),
      'Refresh is only for missing or stale source evidence. Inspect a failure before rerunning.');
  }
  if (key) {
    const execution = rehearse(game, key, args);
    execution.test.tool = tool;
    if (execution.bytes) artifact = savePack(dir, execution.test, execution.bytes);
    run = recordRun(dir, execution);
    result = execution.result;
    phases = execution.phases;
    if (result.verdict !== 'passed') process.exitCode = 1;
  }
  const all = history(dir);
  const summary = index(dir, all, true);
  const observation = observe(game, version(), all, tool);
  localSignal(dir, observation);
  return emit({ run, artifact, result, phases, index: summary.index, observation,
    proposals: summary.proposals, playerQuestion: profile.scenarios[key]?.question });
}

try { await main(); } catch (error) {
  console.error('Godot tools:', error.message);
  process.exitCode = 2;
}
