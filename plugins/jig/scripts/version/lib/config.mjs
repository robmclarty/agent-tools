// `.claude/version.json`: read it, fill in what it leaves out, and refuse what makes no sense.
//
// Every key but the targets has one line in KEYS, with its default and what it has to be. A
// key that is null counts as left out. A config written for v1 loads as it is: its `style`
// stands for a set of defaults, which any key given beside it overrides.

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { refuse } from './refusal.mjs';

export const CONFIG_REL = '.claude/version.json';
export const NOTES_REL = '.claude/version.md';

// ---------------------------------------------------------------- what a value has to be

const rule = (says, test) => ({ says, test });
const one_of = (...values) => rule(values.map((v) => JSON.stringify(v)).join(' or '), (v) => values.includes(v));
const or_null = ({ says, test }) => rule(`${says}, or null`, (v) => v === null || test(v));
const list_of = ({ says, test }) => rule(`a list, each entry ${says}`, (v) => Array.isArray(v) && v.every(test));

const is_object = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const is_text = (v) => typeof v === 'string' && v !== '';
const is_regex = (v) => {
  try {
    return is_text(v) && Boolean(new RegExp(v));
  } catch {
    return false;
  }
};

const flag = rule('true or false', (v) => typeof v === 'boolean');
const text = rule('a string with something in it', is_text);
const regex = rule('a regular expression', is_regex);
const path = rule('a path inside the repository', (v) => is_text(v) && !isAbsolute(v) && !v.split('/').includes('..'));
const marker = rule('a string with `{version}` in it once', (v) => is_text(v) && v.split('{version}').length === 2);
const template = rule('a string with `{version}` or `{tag}` in it', (v) => is_text(v) && /\{version\}|\{tag\}/.test(v));
// CI finds a release's notes by what its heading says ahead of the date.
const heading = rule('one line that starts with `## ` and has `{version}` or `{tag}` ahead of any `{date}`',
  (v) => is_text(v) && v.startsWith('## ') && !v.includes('\n') && template.test(v.split('{date}')[0]));

// ---------------------------------------------------------------- the keys

// What each v1 `style` stands for.
const STYLES = {
  sections: {
    heading: '## v{version} — {date}',
    sections: ['Added', 'Changed', 'Fixed', 'Internal'],
    sectionStyle: 'headings',
    keepEmpty: false,
  },
  'keep-a-changelog': {
    heading: '## [{version}] - {date}',
    sections: ['Added', 'Changed', 'Fixed', 'Removed'],
    sectionStyle: 'headings',
    keepEmpty: true,
  },
  flat: { heading: '## {version}', sections: [], sectionStyle: 'none', keepEmpty: false },
};

const KEYS = {
  driver: [null, or_null(text)],
  // A secondary file that disagrees: rewrite it and report it, or stop.
  skew: ['heal', one_of('heal', 'refuse')],

  'preflight.branch': [null, or_null(text)],
  'preflight.upToDate': [null, or_null(rule('a remote and a branch, like "origin/main"', (v) => is_text(v) && /^[^-/\s][^/\s]*\/\S+$/.test(v)))],
  'preflight.remoteTagCheck': ['auto', one_of('auto', true, false)],

  'marker.commit': ['v{version}', marker],
  'marker.tag': [true, flag],
  'marker.tagName': ['v{version}', marker],
  'marker.tagAuthoritative': [false, flag],
  'marker.legacy': [[], list_of(marker)],

  'range.bodies': [true, flag],
  'range.exclude': [[], list_of(regex)],
  'range.typeMap': [null, or_null(rule('an object from commit types to sections',
    (v) => is_object(v) && Object.values(v).every((s) => s === null || is_text(s))))],

  'semver.preOneBreaking': ['minor', one_of('patch', 'minor', 'major')],
  'semver.prerelease.enabled': [false, flag],
  'semver.prerelease.ids': [['alpha', 'beta', 'rc'], rule('a list of names like "rc"',
    (v) => Array.isArray(v) && v.length > 0 && v.every((id) => is_text(id) && /^[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*$/.test(id)))],
  'semver.prerelease.start': [1, rule('a whole number', (v) => Number.isInteger(v) && v >= 0)],

  'changelog.path': ['CHANGELOG.md', path],
  'changelog.style': ['sections', one_of(...Object.keys(STYLES))],
  'changelog.heading': [(style) => style.heading, heading],
  'changelog.initialHeading': [null, or_null(heading)],
  'changelog.sections': [(style) => style.sections, list_of(text)],
  'changelog.sectionStyle': [(style) => style.sectionStyle, one_of('headings', 'labels', 'none')],
  'changelog.lead': ['none', one_of('none', 'optional')],
  'changelog.preamble': ['# Changelog\n', rule('a string', (v) => typeof v === 'string')],
  'changelog.unreleased.keepEmpty': [(style) => style.keepEmpty, flag],
  'changelog.unreleased.reconcile': ['append', one_of('append', 'commits-win')],
  'changelog.linkRef': [null, or_null(template)],
  'changelog.extract': [null, or_null(regex)],
  'changelog.date': ['local', one_of('local', 'utc')],
  'changelog.draft': ['model', one_of('model', 'conventional')],
  'changelog.review': ['print', one_of('print', 'pause')],
  'changelog.voice': [null, or_null(path)],

  // Paths beside the version files and the changelog that a release may edit and commit.
  extraFiles: [[], list_of(path)],
  verify: [null, or_null(text)],
  'publish.pushTag': [false, flag],
  'publish.pushBranch': [false, flag],
  'publish.confirm': [false, flag],
  'publish.followUps': [[], list_of(text)],
};

// What a config gives for a key, or undefined. Each section on the way has to be an object,
// since a `"marker": "v{version}"` would otherwise pass for a config without a marker.
function lookup(raw, segments) {
  return segments.reduce((o, k, i) => {
    if (o === undefined || o === null) return undefined;
    if (!is_object(o)) refuse('config', `\`${segments.slice(0, i).join('.')}\` in ${CONFIG_REL} must be an object. It is ${JSON.stringify(o)}.`);
    return o[k];
  }, raw);
}

function assign(config, segments, value) {
  const parent = segments.slice(0, -1).reduce((o, k) => (o[k] ??= {}), config);
  parent[segments.at(-1)] = value;
}

// The whole config, as if every key had been written out.
export function expand_config(raw) {
  if (!is_object(raw)) refuse('config', `${CONFIG_REL} must hold a JSON object.`);
  const targets = raw.targets ?? [];
  const discover = raw.discover ?? [];
  if (!Array.isArray(targets) || targets.length === 0) {
    refuse('config', `${CONFIG_REL} must declare a non-empty \`targets\` array — the first entry is the authoritative version source (required even with a \`driver\`).`);
  }
  if (!Array.isArray(discover)) refuse('config', '`discover` must be a list of rules.');
  for (const t of targets) validate_target(t, 'targets');
  for (const d of discover) {
    validate_target(d, 'discover');
    if (typeof d.glob !== 'string') refuse('config', 'every `discover` rule needs a `glob` string.');
  }

  const config = { targets, discover };
  for (const [key, [fallback, { says, test }]] of Object.entries(KEYS)) {
    const segments = key.split('.');
    // `style` comes before the keys it sets the defaults of, so it has been checked by now.
    const value = lookup(raw, segments)
      ?? (typeof fallback === 'function' ? fallback(STYLES[config.changelog.style]) : fallback);
    if (!test(value)) refuse('config', `\`${key}\` in ${CONFIG_REL} must be ${says}. It is ${JSON.stringify(value)}.`);
    assign(config, segments, value);
  }
  return config;
}

// The config as it's written.
export function read_config(root) {
  const file = join(root, CONFIG_REL);
  if (!existsSync(file)) {
    refuse('config', `no ${CONFIG_REL} found — run \`/jig:version init\`, or \`$jig:version init\` in Codex, to generate one.`);
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    return refuse('config', `${CONFIG_REL} is not valid JSON: ${err.message}`);
  }
}

export function load_config(root) {
  return expand_config(read_config(root));
}

// The keys of a config that nothing reads, most likely for a slip of the pen. `$schema` is
// for editors.
export function unknown_keys(raw) {
  const known = ['$schema', 'targets', 'discover', ...Object.keys(KEYS)];
  const walk = (section, above) => Object.entries(section).flatMap(([name, value]) => {
    const key = `${above}${name}`;
    if (known.includes(key)) return [];
    if (!known.some((each) => each.startsWith(`${key}.`))) return [key];
    return is_object(value) ? walk(value, `${key}.`) : [];
  });
  return walk(raw, '');
}

// A key is a dot-path, or a list of segments for a name a dot-path can't say: npm's lockfile
// keeps its own version at `packages[""].version`.
function is_key(key) {
  return is_text(key) || (Array.isArray(key) && key.length > 0 && key.every((k) => typeof k === 'string'));
}

function validate_target(t, where) {
  if (!is_object(t)) refuse('config', `every entry in \`${where}\` must be an object. One is ${JSON.stringify(t)}.`);
  if (t.type === 'json') {
    if (!is_key(t.key)) {
      refuse('config', `every json entry in \`${where}\` needs a \`key\`: a dot-path, or a list of segments.`);
    }
  } else if (t.type === 'regex') {
    if (typeof t.match !== 'string' || t.match.split('{semver}').length !== 2) {
      refuse('config', `every regex entry in \`${where}\` needs a \`match\` literal containing exactly one \`{semver}\` placeholder.`);
    }
  } else {
    refuse('config', `unknown target type in \`${where}\`: ${t.type} (expected json|regex)`);
  }
  if (where === 'targets' && typeof t.path !== 'string') {
    refuse('config', 'every entry in `targets` needs a `path`.');
  }
}

// The repository's own words on releasing, or null.
export function read_notes(root) {
  const file = join(root, NOTES_REL);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

// Echoed to the skill so it never re-parses the config and always sees defaults applied.
export function settings_for(root, config) {
  return {
    marker: config.marker,
    changelog: config.changelog,
    extraFiles: config.extraFiles,
    verify: config.verify,
    publish: config.publish,
    notes: existsSync(join(root, NOTES_REL)) ? NOTES_REL : null,
  };
}
