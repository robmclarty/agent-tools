import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { refuse } from './refusal.mjs';

export const CONFIG_REL = '.claude/version.json';
export const NOTES_REL = '.claude/version.md';

const DEFAULTS = {
  marker: { commit: 'v{version}', tag: false, tagAuthoritative: false, legacy: [] },
  changelog: { path: 'CHANGELOG.md', style: 'sections', linkRef: null },
  verify: null,
  publish: { pushTag: false, pushBranch: false, confirm: false },
};

export function load_config(root) {
  const path = join(root, CONFIG_REL);
  if (!existsSync(path)) {
    refuse('config', `no ${CONFIG_REL} found — run \`/version init\` to generate one.`);
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    refuse('config', `${CONFIG_REL} is not valid JSON: ${err.message}`);
  }
  const config = {
    targets: raw.targets ?? [],
    discover: raw.discover ?? [],
    driver: raw.driver ?? null,
    marker: { ...DEFAULTS.marker, ...(raw.marker ?? {}) },
    changelog: { ...DEFAULTS.changelog, ...(raw.changelog ?? {}) },
    verify: raw.verify ?? DEFAULTS.verify,
    publish: { ...DEFAULTS.publish, ...(raw.publish ?? {}) },
  };
  if (!Array.isArray(config.targets) || config.targets.length === 0) {
    refuse('config', `${CONFIG_REL} must declare a non-empty \`targets\` array — the first entry is the authoritative version source (required even with a \`driver\`).`);
  }
  for (const t of config.targets) validate_target(t, 'targets');
  for (const d of config.discover) {
    if (typeof d.glob !== 'string') refuse('config', 'every `discover` rule needs a `glob` string.');
    validate_target(d, 'discover');
  }
  if (typeof config.marker.commit !== 'string' || !config.marker.commit.includes('{version}')) {
    refuse('config', '`marker.commit` must be a string containing `{version}`.');
  }
  if (!['sections', 'keep-a-changelog', 'flat'].includes(config.changelog.style)) {
    refuse('config', `unknown changelog style: ${config.changelog.style} (expected sections|keep-a-changelog|flat)`);
  }
  return config;
}

function validate_target(t, where) {
  if (t.type === 'json') {
    if (typeof t.key !== 'string' || t.key === '') {
      refuse('config', `every json entry in \`${where}\` needs a dot-path \`key\`.`);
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

// Echoed to the skill so it never re-parses the config and always sees defaults applied.
export function settings_for(root, config) {
  return {
    marker: config.marker,
    changelog: config.changelog,
    verify: config.verify,
    publish: config.publish,
    notes: existsSync(join(root, NOTES_REL)) ? NOTES_REL : null,
  };
}
