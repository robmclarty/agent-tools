// Only copy the marketplace source. Run from a different repo, including
// spaces in both paths, so relative-to-cwd and checkout-only links fail.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
const source = fileURLToPath(new URL('..', import.meta.url));
const target = { type: 'json', path: 'package.json', key: 'version' };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'jig install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const plugin = join(dir, 'installed jig');
  cpSync(source, plugin, { recursive: true });
  const skills = {};
  for (const path of json(join(plugin, '.codex-plugin/plugin.json')).skills) {
    const file = join(plugin, path, 'SKILL.md');
    const name = read(file).match(/^name: (.+)$/m)[1];
    skills[name] = file;
  }
  const cwd = join(dir, 'consumer repo');
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  const run = (file, ...args) => execFileSync(file, args, {
    cwd, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, TMPDIR: dir },
  }).trim();
  const git = (...args) => run('git', ...args);
  const write = (path, value) => writeFileSync(join(cwd, path),
    typeof value === 'string' ? value : JSON.stringify(value));
  const save = message => {
    git('add', '-A');
    git('commit', '-qm', message);
  };
  git('init', '-qb', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  write('package.json', { version: '1.2.3' });

  // Exercise the actual preflight snippet with the installed resource it links.
  const skill = skills.version;
  const text = read(skill);
  const engine = resolve(dirname(skill), text.match(/\]\(([^)]+release\.mjs)\)/)[1]);
  const preflight = text.split('```sh\n')[1].split('```')[0];
  function version(mode) {
    const command = preflight.replace('"/absolute/plugin/root/scripts/version/release.mjs"', '"$1"')
      .replace('"MODE"', '"$2"');
    const output = run('sh', '-c', command, 'version', engine, mode);
    const [file, ...lines] = output.split('\n');
    const result = json(file.slice('Result file '.length));
    assert.deepEqual(JSON.parse(lines.join('\n')), result);
    return result;
  }
  return { cwd, skills, write, save, git, run, version };
}

test('installed commit example passes literal TIL through the filtered engine', t => {
  const { skills, write, save, git, run } = fixture(t);
  save('initial');
  const skill = skills.commit;
  const resource = pattern => resolve(dirname(skill), read(skill).match(pattern)[1]);
  const script = resource(/\]\(([^)]+commit\.sh)\)/);
  const example = read(resource(/\]\(([^)]+workflow\.md)\)/)).split('```bash\n')[1].split('```')[0];
  write('new file', 'change');
  write('.env', 'ignored');
  run('sh', '-c', example.replace(/^.*? <</, '"$1" -- "new file" .env <<')
    .replace('IST is', '$HOME is'), 'commit', script);
  assert.match(git('log', '-1', '--format=%B'), /^fix\(internal-tools\):[\s\S]*\nTIL: .*\$HOME/);
  assert.equal(git('diff', '--name-only', 'HEAD^', 'HEAD'), 'new file');
});

test('init detects migration inputs without writes, then initial release uses the config', t => {
  const { write, save, git, version } = fixture(t);
  write('.claude/version.md', 'Local release only.');
  save('feat: initial feature');
  const init = version('init');
  assert.equal(init.mode, 'init');
  assert.equal(init.existing.config, null);
  assert.equal(init.candidates.package_json.version, '1.2.3');
  assert.equal(git('status', '--porcelain'), '');
  write('.claude/version.json', { targets: [target] });
  save('chore: configure releases');
  const bump = version('minor');
  assert.equal(bump.since, null);
  assert.equal(bump.settings.notes, '.claude/version.md');
  assert.equal(bump.new, '1.3.0');
});

test('patch reports the release range and Unreleased entry and writes once', t => {
  const { cwd, write, save, git, version } = fixture(t);
  write('.claude/version.json', { targets: [target], changelog: { style: 'flat' } });
  save('v1.2.3');
  const since = git('rev-parse', 'HEAD');
  write('CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- Fixed search.\n');
  save('fix: repair search');
  const bump = version('patch');
  assert.equal(bump.mode, 'bump');
  assert.equal(bump.since, since);
  assert.equal(bump.new, '1.2.4');
  assert.equal(json(join(cwd, 'package.json')).version, bump.new);
  assert.equal(bump.changelog.unreleased.has_entries, true);
  assert.equal(bump.settings.changelog.style, 'flat');
});

test('invalid arguments and dirty bumps leave work alone, repair realigns discovered targets', t => {
  const { cwd, write, save, git, version } = fixture(t);
  write('.claude/version.json', {
    targets: [target], discover: [{ type: 'json', glob: 'extra*.json', key: 'version' }],
  });
  write('extra.json', { version: '0.1.0' });
  save('initial');
  assert.equal(version('bad').error_type, 'usage');
  write('work', 'keep');
  assert.equal(version('major').error_type, 'dirty_tree');
  assert.equal(git('status', '--porcelain'), '?? work');
  const repair = version('--repair-skew');
  assert.equal(repair.mode, 'repair-skew');
  assert.equal(repair.changed_count, 1);
  assert.equal(json(join(cwd, 'extra.json')).version, '1.2.3');
  assert.equal(git('diff', '--name-only'), 'extra.json');
  assert.equal(git('diff', '--cached'), '');
});
