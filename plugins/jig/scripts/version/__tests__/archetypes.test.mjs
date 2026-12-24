// Every shape of config, from `doctor` to the push.
//
// fixtures/configs/ holds the shapes in use since v1, and fixtures/archetypes/ those that
// repositories with a version skill of their own would move to. Each gets a repository of its
// shape with 1.2.3 released, two changes since and a bare remote. `doctor` has nothing to say
// about it, a release goes all the way with a scripted model, and `doctor` has nothing to say
// about what that leaves. The checks that the configs name are stand-ins that write down how
// they were called.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ENV, add_remote, engine, fill_section, git, json, read, release, scratch_repo, sha, write } from './helpers/repo.mjs';

const CONFIGS = Object.fromEntries(['configs', 'archetypes'].flatMap((folder) => {
  const dir = new URL(`./fixtures/${folder}/`, import.meta.url);
  return readdirSync(dir).map((name) => [name.replace(/\.json$/, ''), readFileSync(new URL(name, dir), 'utf8')]);
}));

const BIN = mkdtempSync(join(tmpdir(), 'jig-bin-'));
process.on('exit', () => rmSync(BIN, { recursive: true, force: true }));
for (const name of ['mise', 'pnpm']) write(BIN, { [name]: `#!/bin/sh\necho "${name} $*" >> .git/checked\n` });
ENV.PATH = `${BIN}:${ENV.PATH}`;

// ---------------------------------------------------------------- a repository of its shape

// What stands around a version where `doctor` or a tool reads the file as well.
const AROUND = {
  'Info.plist': (literal) => `<plist version="1.0">\n<dict>\n    ${literal}\n</dict>\n</plist>\n`,
  'pyproject.toml': (literal) => `[project]\n${literal}\nrequires-python = ">=3.11"\n`,
  'uv.lock': (literal) => `version = 1\n\n[[package]]\n${literal}\nsource = { virtual = "." }\n`,
};

// The version files that a config names, at a version. A glob finds two of each.
function version_files({ targets, discover = [] }, version) {
  const found = discover.flatMap((rule) => ['one', 'two'].map((name) => ({ ...rule, path: rule.glob.replace('*', name) })));
  const files = {};
  for (const { type, path, key, match } of [...targets, ...found]) {
    if (type === 'regex') {
      const literal = match.replace('{semver}', version);
      files[path] = AROUND[path]?.(literal) ?? `// The version.\n${literal}\n`;
    } else {
      const segments = Array.isArray(key) ? key : key.split('.');
      files[path] ??= { name: 'example', private: true };
      segments.slice(0, -1).reduce((value, segment) => (value[segment] ??= {}), files[path])[segments.at(-1)] = version;
    }
  }
  return Object.fromEntries(Object.entries(files).map(([path, content]) => [path, typeof content === 'string' ? content : json(content)]));
}

const WRITTEN = '### Added\n\n- Filters, written down as they were made.';

// A changelog with these headings. An Unreleased section holds what was written so far.
function changelog({ preamble = '# Changelog\n' }, headings, links = []) {
  const entries = headings.map((heading) => `${heading}\n\n${/unreleased/i.test(heading) ? WRITTEN : '- Start.'}\n`);
  return [preamble, ...entries, ...(links.length > 0 ? [`${links.join('\n')}\n`] : [])].join('\n');
}

// How the release workflows in use take the notes out of the changelog: what awk is given, and
// the line it looks for.
const BY_TAG = ['tag="$TAG"', '"^## " tag "([ ]|$)"'];
const BY_VERSION = ['ver="${TAG#v}"', '"^## " ver "([ ]|$)"'];
const BY_BRACKETS = ['ver="${TAG#v}"', '"^## \\\\[" ver "\\\\]"'];
const notes_step = ([given, line]) => `awk -v ${given} '$0 ~ ${line} {found=1; next} found && /^## / {exit} found' CHANGELOG.md`;
const workflow = (ci) => `on: { push: { tags: ['v*'] } }
jobs:
  release:
    steps:
      - run: |
          ${notes_step(ci)} > notes.md
          gh release create "$TAG" --notes-file notes.md
`;

// ---------------------------------------------------------------- the shapes

// What a model writes in each kind of section.
const BODIES = {
  headings: '### Added\n\n- Filters.\n\n### Fixed\n\n- Names are quoted.',
  labels: '- **Added:** filters.\n- **Fixed:** names are quoted.',
  none: '- Filters.\n- Names are quoted.',
};

// The headings before the release and after it.
const PLAIN = [['## v1.2.3 — 2026-01-02'], ['## v1.3.0 — {date}', '## v1.2.3 — 2026-01-02']];
const FLAT = [['## 1.2.3'], ['## 1.3.0', '## 1.2.3']];
const BRACKETS = [['## [1.2.3] - 2026-01-02'], ['## [1.3.0] - {date}', '## [1.2.3] - 2026-01-02']];
const KEPT = [['## [Unreleased]', '## [1.2.3] - 2026-01-02'], ['## [Unreleased]', '## [1.3.0] - {date}', '## [1.2.3] - 2026-01-02']];
const TAKEN = [['## [Unreleased]', '## [1.2.3] - 2026-01-02'], ['## [1.3.0] - {date}', '## [1.2.3] - 2026-01-02']];
const IN_WORDS = [['## v1.2.3 — initial release'], ['## v1.3.0 — {date}', '## v1.2.3 — initial release']];

const NPM = 'https://www.npmjs.com/package/example/v';

// For each: how 1.2.3 was marked (`last`), what marks 1.3.0 (`subject`, `tag`), what goes to
// the remote (`sent`), and whatever else a repository of that shape has.
const SHAPES = {
  'one-package': { headings: PLAIN, sent: ['main', 'v1.3.0'], ci: BY_TAG },
  untagged: { headings: PLAIN, last: 'v1.2.3', tag: null },
  'conventional-untagged': { headings: PLAIN, last: 'chore(release): release 1.2.3', subject: 'chore(release): release 1.3.0', tag: null },
  'tags-lead': { headings: PLAIN, last: { subject: 'chore(release): bump Example to v1.2.3', tag: 'v1.2.3' }, sent: [null, 'v1.3.0'], ci: BY_TAG },
  'two-manifests': { headings: PLAIN },
  workspace: { headings: PLAIN },
  'app-and-constant': { headings: PLAIN, last: 'chore: release 1.2.3', subject: 'chore: release 1.3.0', tag: null },
  'kept-unreleased': { headings: KEPT, section: WRITTEN, sent: [null, 'v1.3.0'] },
  'conventional-keep-a-changelog': { headings: BRACKETS, last: { subject: 'chore(release): 1.2.3', tag: 'v1.2.3' }, subject: 'chore(release): 1.3.0' },
  'catalog-flat': { headings: FLAT, sent: [null, 'v1.3.0'] },
  plist: { headings: PLAIN, sent: ['main', 'v1.3.0'] },
  'python-lockstep': { headings: PLAIN, last: 'chore(release): bump Example to 1.2.3 and add changelog' },

  'link-references': {
    headings: TAKEN, section: WRITTEN, sent: [null, 'v1.3.0'], ci: BY_BRACKETS,
    links: [[`[1.2.3]: ${NPM}/1.2.3`], [`[1.3.0]: ${NPM}/1.3.0`, `[1.2.3]: ${NPM}/1.2.3`]],
  },
  'labels-and-exemplars': {
    headings: BRACKETS, last: { subject: 'chore: release 1.2.3', tag: 'v1.2.3' }, subject: 'chore: release 1.3.0', sent: ['main', 'v1.3.0'], ci: BY_BRACKETS,
    files: { 'checkride.config.json': { checks: { prose: { exemplars: 'docs/voice' } } }, 'docs/voice/one.md': 'Plain words.\n' }, voice: 'docs/voice',
  },
  'labels-untagged': { headings: BRACKETS, last: 'chore: release 1.2.3', subject: 'chore: release 1.3.0', tag: null },
  'level-with-origin': {
    headings: FLAT, body: `Lists can be cut down now.\n\n${BODIES.none}`, sent: [null, 'v1.3.0'], ci: BY_VERSION,
    follow_ups: ['Push main so v1.3.0 sits on the branch.', 'Approve the paused publish run.'],
  },
  'first-release-in-words': { headings: IN_WORDS, ci: BY_TAG, follow_ups: ['Ship it with: git push origin main v1.3.0'] },
  'ledger-and-roadmap': {
    headings: [['## 1.2.3 — 2026-01-02'], ['## 1.3.0 — {date}', '## 1.2.3 — 2026-01-02']],
    last: { subject: 'chore(release): v1.2.3', tag: 'v1.2.3' }, subject: 'chore(release): v1.3.0', sent: [null, 'v1.3.0'],
    files: { 'docs/roadmap.md': '- 1.3.0: filters\n' }, edits: { 'docs/roadmap.md': '- 1.3.0, out: filters\n' },
    left_out: ['chore(plan): plan filters', 'chore(core): start filters'],
  },
  'tags-lead-kept-unreleased': { headings: KEPT, section: WRITTEN, sent: [null, 'v1.3.0'] },
  'lockfile-and-list': { headings: FLAT, last: 'v1.2.3', tag: null, section: '- Add filters\n- Quote names' },
  'strict-workspace': { headings: IN_WORDS, sent: [null, 'v1.3.0'] },
};

test('every config has a shape here, and every shape a config', () => {
  assert.deepEqual(Object.keys(CONFIGS).sort(), Object.keys(SHAPES).sort());
});

for (const [name, shape] of Object.entries(SHAPES)) {
  const {
    headings: [before, after], links = [[], []], files = {}, edits = {}, left_out = [], voice = null, ci,
    last = { subject: 'v1.2.3', tag: 'v1.2.3' }, subject = 'v1.3.0', tag = 'v1.3.0', sent = [null, null], follow_ups = [],
  } = shape;

  test(`${name}: doctor finds nothing, and a release goes all the way`, (t) => {
    const config = JSON.parse(CONFIGS[name]);
    const root = scratch_repo(t, {
      files: {
        ...version_files(config, '1.2.3'),
        'CHANGELOG.md': changelog(config.changelog, before, links[0]),
        ...(ci ? { '.github/workflows/release.yaml': workflow(ci) } : {}),
        ...files,
      },
      config: CONFIGS[name],
      commits: ['feat: add search', last, ...left_out, 'feat: add filters', 'fix: quote names'],
    });
    const remote = add_remote(root);
    assert.deepEqual(engine(root, 'doctor').out.findings, []);

    const { out: plan } = engine(root, 'minor');
    assert.equal(plan.mode, 'planned', plan.message);
    assert.deepEqual(plan.commits.map((each) => each.subject), ['fix: quote names', 'feat: add filters']);
    assert.equal(plan.excluded, left_out.length);
    assert.equal(plan.voice.source, voice);
    const body = shape.section ?? shape.body ?? BODIES[plan.format.sectionStyle];
    // Entries that were there already only need their marker taken out.
    if (plan.changelog.marker !== null) fill_section(root, plan, shape.section === undefined ? body : '');
    write(root, edits);

    const { out: done } = release(root, 'finish');
    assert.equal(done.mode, 'finished', JSON.stringify(done));
    assert.deepEqual([done.tag, done.section, done.push.follow_ups], [tag, body, follow_ups]);
    assert.equal(done.push.confirm, config.publish?.confirm === true);
    const released = version_files(config, '1.3.0');
    for (const [path, text] of Object.entries(released)) assert.equal(read(root, path), text, path);
    const [says, ...changed] = git(root, 'show', '--name-only', '--format=%s', 'HEAD').split('\n').filter((line) => line !== '');
    assert.equal(says, subject);
    assert.deepEqual(changed, [...Object.keys(released), 'CHANGELOG.md', ...Object.keys(edits)].sort());
    assert.equal(git(root, 'status', '--porcelain'), '');
    const lines = read(root, 'CHANGELOG.md').replaceAll(plan.date, '{date}').split('\n');
    assert.deepEqual(lines.filter((line) => line.startsWith('## ')), after);
    assert.deepEqual(lines.filter((line) => line.startsWith('[')), links[1]);
    if (config.verify) assert.equal(read(root, '.git/checked'), `${config.verify}\n`);
    if (ci) {
      const notes = execFileSync('sh', ['-c', notes_step(ci)], { cwd: root, encoding: 'utf8', env: { ...ENV, TAG: tag } });
      assert.equal(notes.trim(), body);
    }

    const [branch, sent_tag] = sent;
    const nothing = branch === null && sent_tag === null;
    assert.deepEqual(release(root, 'push').out, nothing ? { mode: 'push_skipped', reason: 'not_configured' } : { mode: 'pushed', branch, tag: sent_tag });
    assert.equal(sha(remote, 'main') === sha(root), branch !== null);
    assert.equal(git(remote, 'tag', '--list', 'v1.3.0'), sent_tag ?? '');
    if (sent_tag !== null) assert.equal(sha(remote, sent_tag), sha(root));
    assert.deepEqual(engine(root, 'doctor').out.findings, []);
  });
}
