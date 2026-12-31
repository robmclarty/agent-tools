// Tests for .claude/version.json: what a config stands for once its defaults are filled in,
// and what each key refuses.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { basename } from 'node:path';
import { test } from 'node:test';
import { expand_config } from '../lib/config.mjs';
import { refused, scratch_repo } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

// ---------------------------------------------------------------- defaults and presets

const DEFAULTS = {
  driver: null,
  skew: 'heal',
  preflight: { branch: null, upToDate: null, remoteTagCheck: 'auto' },
  marker: { commit: 'v{version}', tag: true, tagName: 'v{version}', tagAuthoritative: false, legacy: [] },
  range: { bodies: true, exclude: [], typeMap: null },
  semver: { preOneBreaking: 'minor', prerelease: { enabled: false, ids: ['alpha', 'beta', 'rc'], start: 1 } },
  changelog: {
    path: 'CHANGELOG.md',
    style: 'sections',
    heading: '## v{version} — {date}',
    initialHeading: null,
    sections: ['Added', 'Changed', 'Fixed', 'Internal'],
    sectionStyle: 'headings',
    lead: 'none',
    preamble: '# Changelog\n',
    unreleased: { keepEmpty: false, reconcile: 'append' },
    linkRef: null,
    extract: null,
    date: 'local',
    draft: 'model',
    review: 'print',
    voice: null,
  },
  extraFiles: [],
  verify: null,
  publish: { pushTag: false, pushBranch: false, confirm: false, followUps: [] },
};

// What a v1 style sets that isn't the default already.
const STYLES = {
  sections: {},
  'keep-a-changelog': {
    heading: '## [{version}] - {date}',
    sections: ['Added', 'Changed', 'Fixed', 'Removed'],
    unreleased: { keepEmpty: true },
  },
  flat: { heading: '## {version}', sections: [], sectionStyle: 'none' },
};

const is_object = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

// `over` laid on `base`, key by key all the way down. A null leaves the base as it is.
function laid_on(base, over) {
  const result = { ...base };
  for (const [key, value] of Object.entries(over)) {
    if (value !== null) result[key] = is_object(value) && is_object(base[key]) ? laid_on(base[key], value) : value;
  }
  return result;
}

test('a config that only names its targets gets every default', () => {
  assert.deepEqual(expand_config({ targets: [PACKAGE] }), { targets: [PACKAGE], discover: [], ...DEFAULTS });
});

test('a null is as good as leaving the key out', () => {
  assert.deepEqual(
    expand_config({ targets: [PACKAGE], discover: null, driver: null, marker: { tag: null }, changelog: { style: null } }),
    expand_config({ targets: [PACKAGE] }),
  );
});

const CONFIGS = new URL('./fixtures/configs/', import.meta.url);

for (const file of readdirSync(CONFIGS)) {
  test(`a v1 config expands to its style and its own keys: ${basename(file, '.json')}`, () => {
    const raw = JSON.parse(readFileSync(new URL(file, CONFIGS), 'utf8'));
    const styled = laid_on(DEFAULTS, { changelog: STYLES[raw.changelog.style] });
    assert.deepEqual(expand_config(raw), laid_on({ discover: [], ...styled }, raw));
  });
}

test('a key beside a style overrides it, and the rest of the style stays', () => {
  const { changelog } = expand_config({
    targets: [PACKAGE],
    changelog: { style: 'keep-a-changelog', sections: ['Added', 'Internal'], unreleased: { keepEmpty: false } },
  });
  assert.equal(changelog.heading, '## [{version}] - {date}');
  assert.deepEqual(changelog.sections, ['Added', 'Internal']);
  assert.deepEqual(changelog.unreleased, { keepEmpty: false, reconcile: 'append' });
});

// ---------------------------------------------------------------- what each key refuses

const BAD = {
  driver: ['', 3],
  skew: ['ignore', true],
  'preflight.branch': ['', ['main']],
  'preflight.upToDate': ['main', 'origin/', '--upload-pack=x/main', ['origin/main']],
  'preflight.remoteTagCheck': ['always'],
  'marker.commit': ['release', '{version} {version}'],
  'marker.tag': ['v{version}'],
  'marker.tagName': ['latest', true],
  'marker.tagAuthoritative': ['yes'],
  'marker.legacy': ['v{version}', ['release']],
  'range.bodies': [0],
  'range.exclude': ['^chore', ['(']],
  'range.typeMap': [['feat'], { feat: 1 }],
  'semver.preOneBreaking': ['none'],
  'semver.prerelease.enabled': ['rc'],
  'semver.prerelease.ids': [[], ['1'], ['rc.1'], 'rc'],
  'semver.prerelease.start': [-1, 1.5, '1'],
  'changelog.path': ['', '../CHANGELOG.md', '/CHANGELOG.md'],
  'changelog.style': ['fancy'],
  'changelog.heading': ['v{version}', '## {date}', '## {date} {version}', '## {version}\n'],
  'changelog.initialHeading': ['## First release'],
  'changelog.sections': ['Added', ['']],
  'changelog.sectionStyle': ['bold'],
  'changelog.lead': ['required'],
  'changelog.preamble': [['# Changelog']],
  'changelog.unreleased.keepEmpty': ['no'],
  'changelog.unreleased.reconcile': ['merge'],
  'changelog.linkRef': ['https://example.com'],
  'changelog.extract': ['('],
  'changelog.date': ['gmt'],
  'changelog.draft': ['engine'],
  'changelog.review': ['skip'],
  'changelog.voice': ['../voice'],
  extraFiles: ['docs/plan.md', ['../plan.md']],
  verify: [['pnpm', 'check'], ''],
  'publish.pushTag': ['origin'],
  'publish.pushBranch': [1],
  'publish.confirm': ['always'],
  'publish.followUps': ['Tell everyone.', ['']],
};

function leaves(value, prefix = '') {
  return Object.entries(value).flatMap(([key, v]) => (is_object(v) ? leaves(v, `${prefix}${key}.`) : [`${prefix}${key}`]));
}

test('every key has a value that it refuses below', () => {
  assert.deepEqual(Object.keys(BAD), leaves(DEFAULTS));
});

for (const [key, values] of Object.entries(BAD)) {
  test(`\`${key}\` refuses ${values.map((v) => JSON.stringify(v)).join(', ')}`, () => {
    for (const value of values) {
      const nested = key.split('.').reduceRight((v, k) => ({ [k]: v }), value);
      assert.throws(() => expand_config({ targets: [PACKAGE], ...nested }), (err) => {
        assert.equal(err.error_type, 'config');
        assert.ok(err.message.includes(`\`${key}\``), err.message);
        return true;
      });
    }
  });
}

test('a section that is not an object is refused by name', () => {
  assert.throws(() => expand_config({ targets: [PACKAGE], marker: 'v{version}' }), /`marker`.*must be an object/);
  assert.throws(() => expand_config({ targets: [PACKAGE], changelog: { unreleased: true } }), /`changelog\.unreleased`.*must be an object/);
});

test('a bad value stops a bump before anything is written', (t) => {
  const root = scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' } },
    config: { targets: [PACKAGE], skew: 'ignore' },
  });
  const { type, message } = refused(root, 'patch');
  assert.equal(type, 'config');
  assert.match(message, /`skew`.*"ignore"/);
});

// `/version` is the repository's own skill, where it has one, and that one knows no `init`.
test('without a config the engine names the command that writes one, as either client has it', (t) => {
  const { type, message } = refused(scratch_repo(t, { files: { 'package.json': { version: '1.2.3' } } }), 'patch');
  assert.equal(type, 'config');
  assert.match(message, /`\/jig:version init`, or `\$jig:version init` in Codex/);
});
