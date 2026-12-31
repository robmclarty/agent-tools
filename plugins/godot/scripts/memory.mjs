// Private, append-only observations. A disposable index is the only automatic repair.
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest, id, json, requireThat } from './project.mjs';

export const hash = value => digest(JSON.stringify(value));
const namePattern = /^[0-9a-f]{64}$/;

function folder(dir, create = false) {
  const path = resolve(dir);
  if (dirname(path) !== path) folder(dirname(path), create);
  let stat;
  try { stat = lstatSync(path); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    if (create) mkdirSync(path, { mode: 0o700, recursive: true });
    return;
  }
  requireThat(stat.isDirectory(), 'State folders must be directories without links');
}
function save(file, bytes, immutable) {
  folder(dirname(file), true);
  const tmp = join(dirname(file), '.' + randomUUID() + '.tmp');
  writeFileSync(tmp, bytes, { mode: 0o600, flag: 'wx' });
  try {
    if (immutable) {
      try { linkSync(tmp, file); } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        requireThat(lstatSync(file).isFile() && readFileSync(file).equals(Buffer.from(bytes)),
          'Unexpected change to immutable evidence');
      }
    } else renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}
export function savePack(dir, test, bytes) {
  requireThat(digest(bytes) === test.packHash, 'Pack digest mismatch');
  const file = join(dir, 'packs', test.packHash + '.pck');
  save(file, bytes, true);
  return file;
}

export function append(dir, event) {
  const entry = { schema: 'godot.event/1', at: new Date().toISOString(), ...event };
  const key = hash(entry);
  save(join(dir, 'history', key + '.json'), JSON.stringify(entry, null, 2) + '\n', true);
  return key;
}

export function history(dir) {
  const data = join(dir, 'history');
  folder(data);
  if (!existsSync(data)) return [];
  return readdirSync(data).filter(f => f.endsWith('.json')).map(file => {
    const row = json(join(data, file));
    const key = hash(row);
    requireThat(file === key + '.json' && row.schema === 'godot.event/1'
      && id(row.repo) && ['run', 'note', 'decision'].includes(row.type) && Number.isFinite(Date.parse(row.at)),
      'History changed. Check the original evidence before rebuilding.');
    return { ...row, key };
  }).sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));
}

// The state argument must point to a dedicated store. Never adopt an ordinary
// project with an unrelated index.json as a repair target.
export function checkStore(dir) {
  folder(dir);
  if (!existsSync(dir)) return;
  const entries = readdirSync(dir);
  const known = new Set(['history', 'packs', 'index.json', 'observation.json', 'module.json', '.DS_Store']);
  requireThat(entries.every(name => known.has(name) || /^\.[a-f0-9-]{36}\.tmp$/.test(name)),
    'Choose a dedicated state folder, separate from other work');
  if (!entries.includes('history')) {
    for (const name of ['index.json', 'observation.json', 'module.json']) {
      if (entries.includes(name)) {
        const row = json(join(dir, name));
        requireThat(row.schema === 'godot.' + name.slice(0, -5) + '/1', 'Unrelated state file, refusing to overwrite');
      }
    }
  }
}

export function recordRun(dir, execution) {
  const { test, result, phases } = execution;
  return append(dir, { type: 'run', repo: test.repo, test, result, phases });
}
export function note(dir, rows, { run, tag, kind, why }) {
  const prior = rows.find(r => r.type === 'run' && r.key === run);
  requireThat(prior && id(tag) && ['tool', 'change', 'rethink'].includes(kind)
    && typeof why === 'string' && why.trim() && why.length <= 600,
    'A note needs an existing run, short tag, tool/change/rethink and a local reason');
  const duplicate = rows.find(r => r.type === 'note' && r.run === run && r.tag === tag && r.kind === kind);
  if (duplicate) {
    requireThat(duplicate.why === why, 'That run already has a different note for this pattern');
    return duplicate.key;
  }
  return append(dir, { type: 'note', repo: prior.repo, run, tag, kind, why });
}

const playbook = {
  'timing-samples': ['change', 'Check the first missing, repeated or out-of-order trial. Keep the same physics rate throughout.'],
  'timing-boundary': ['change', 'Extend the search until both ends miss. Confirm the trial resets fully after a win.'],
  'timing-window': ['rethink', 'Compare the cue and contiguous success window with a new player’s attempts before retuning.'],
  'host-certificates': ['environment', 'Separate host setup errors from gameplay. Verify the same probe under a working host.'],
  'no-completion': ['change', 'Locate the last completed step. Emit a milestone and test a forced early exit.'],
  'engine-error': ['change', 'Isolate the first engine error. Check driver and build identity before changing gameplay.'],
  'shutdown': ['change', 'Test teardown separately. Check the log after completion and compare a clean shutdown.'],
  'empty-suite': ['change', 'Check the selected suite and require positive execution evidence.'],
  'missing-artifact': ['tool', 'Add a package inventory check with a deliberately missing artifact.'],
  'timeout': ['change', 'Find the stalled phase. Reproduce it with a bounded wait and a healthy control.'],
  'output-limit': ['tool', 'Test a streaming log reader with an error near the end of a long run.'],
};
const choices = {
  tool: 'Design the smallest reusable command for this repeated action.',
  change: 'Compare one change to the current workflow against the original failure.',
  rethink: 'Challenge the earlier assumption. Include a counterexample and a reason to keep the current solution.',
};

export function proposals(rows) {
  const groups = new Map(), decisions = new Map();
  const runs = new Map(rows.filter(e => e.type === 'run').map(e => [e.key, e]));
  function add(key, kind, idea, run) {
    const g = groups.get(key) ?? { key, kind, idea, runs: new Set(), repos: new Set() };
    g.runs.add(run.key);
    g.repos.add(run.repo);
    groups.set(key, g);
  }
  for (const entry of rows) {
    if (entry.type === 'run' && entry.result.verdict !== 'passed') {
      const reasons = entry.result.reasons;
      const reason = reasons.includes('host-certificates') ? 'host-certificates' : reasons[0];
      const [kind, idea] = Object.hasOwn(playbook, reason) ? playbook[reason] :
        ['change', 'Reduce the failing run to an isolated case. Record the expected result before changing the tool.'];
      add('observed/' + entry.result.phase + '/' + reason, kind, idea, entry);
    } else if (entry.type === 'note') {
      const source = runs.get(entry.run);
      requireThat(source && source.repo === entry.repo && Object.hasOwn(choices, entry.kind) && id(entry.tag),
        'A note lost its source run');
      add(entry.kind + '/' + entry.tag, entry.kind, choices[entry.kind], source);
    } else if (entry.type === 'decision') {
      decisions.set(entry.proposal, entry);
    }
  }
  return [...groups.values()].map(group => {
    const evidence = [...group.runs].sort(), repos = [...group.repos].sort();
    const fingerprint = hash([group.key, group.idea, evidence]);
    const past = decisions.get(group.key);
    const status = !past ? 'open' : past.fingerprint === fingerprint ? past.outcome : 'reconsider';
    const examples = evidence.map(key => {
      const { repo, test, result } = runs.get(key);
      return { run: key, repo, scenario: test.scenario, target: test.target, phase: result.phase, verdict: result.verdict,
        ...(result.sites && { sites: result.sites }) };
    });
    const subject = group.key.split('/').at(-1).replaceAll('-', ' ');
    return { proposal: group.key, kind: group.kind, subject, idea: group.idea, repos, evidence, examples, fingerprint, status,
      prior: past?.key, scope: group.kind === 'environment' ? 'host' : repos.length > 1 ? 'plugin' : 'game',
      verify: 'Replay the failure, a healthy control and a different scenario. Keep a rollback and the human question.' };
  });
}

export function decide(dir, rows, { proposal, fingerprint, outcome, why }) {
  const item = proposals(rows).find(p => p.proposal === proposal);
  requireThat(item && item.fingerprint === fingerprint && namePattern.test(fingerprint),
    'The evidence changed. Review the current proposal.');
  requireThat(['defer', 'decline', 'tested', 'supersede'].includes(outcome)
    && typeof why === 'string' && why.trim() && why.length <= 600, 'Supply a disposition and a short reason');
  const last = rows.find(r => r.key === item.prior);
  if (last && last.fingerprint === fingerprint && last.outcome === outcome && last.why === why) return last.key;
  return append(dir, { type: 'decision', repo: item.repos[0], proposal, fingerprint, outcome, why,
    previous: item.prior, evidence: item.evidence });
}

export function review(rowSets) {
  const records = [...new Map(rowSets.flat().map(r => [r.key, r])).values()]
    .sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));
  const runs = records.filter(r => r.type === 'run');
  const archiveComparisons = [];
  for (const candidate of runs) {
    const { repo, test, result } = candidate;
    if (!test.archiveHash || !['play', 'reopen'].includes(result.phase)) continue;
    const baseline = runs.findLast(r => r.repo === repo && r.test.scenario === test.scenario
      && r.at <= candidate.at && !r.test.archiveHash && r.test.target === 'existing-pack'
      && r.test.driverHash === test.driverHash && r.test.engine === test.engine
      && r.test.fps === test.fps && r.test.limit === test.limit && r.test.timeout === test.timeout
      && r.test.argsHash === test.argsHash
      && !!r.test.reopen === !!test.reopen && (!test.reopen || r.test.inputs === test.inputs)
      && r.test.packHash === test.packHash && r.result.phase === candidate.result.phase);
    if (baseline) archiveComparisons.push({ repo, scenario: test.scenario, baseline: baseline.key,
      archive: candidate.key, sameVerdict: result.verdict === baseline.result.verdict, verdict: result.verdict });
  }
  return { runs: runs.length, falsePassesPrevented: runs.filter(r => r.result.exit === 0 && r.result.verdict !== 'passed').length,
    archiveComparisons, proposals: proposals(records) };
}

export function index(dir, rows, repair = false) {
  const file = join(dir, 'index.json');
  const value = { schema: 'godot.index/1', events: rows.map(r => r.key), ...review([rows]) };
  const bytes = JSON.stringify(value, null, 2) + '\n';
  let state = 'missing';
  if (existsSync(file)) {
    requireThat(lstatSync(file).isFile(), 'Unexpected index link');
    const previous = readFileSync(file, 'utf8');
    state = previous === bytes ? 'current' : 'outdated';
    if (state === 'outdated') {
      let prior;
      try { prior = JSON.parse(previous); } catch { /* recover a torn, derived view */ }
      if (Array.isArray(prior?.events)) {
        const present = new Set(value.events);
        requireThat(prior.events.every(key => present.has(key)), 'History is missing events. Preserve the old index.');
      }
    }
  }
  if (repair && state !== 'current') {
    save(file, bytes, false);
    requireThat(readFileSync(file, 'utf8') === bytes, 'Index verification failed');
    state = 'rebuilt';
  }
  return { ...value, index: state };
}

export function localSignal(dir, summary, name = 'observation.json') {
  requireThat(['observation.json', 'module.json'].includes(name), 'Invalid observation target');
  const file = join(dir, name), text = JSON.stringify(summary, null, 2) + '\n';
  if (existsSync(file)) {
    requireThat(lstatSync(file).isFile(), 'Unexpected observation link');
    if (readFileSync(file, 'utf8') === text) return;
  }
  save(file, text, false);
}
