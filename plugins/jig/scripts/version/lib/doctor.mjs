// `doctor` holds a config against the repository it's for, and says what would go wrong with a
// release or quietly come out wrong. It reads only, and asks no remote.
//
// A finding's `id` never changes, so it can be looked up. Its `severity` is one of two:
//
//   error     a release would stop, or go out wrong
//   warning   a release would go through, and something about it is likely not meant

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { heading_anchor, heading_template, headings_in, read_changelog, version_in_heading } from './changelog.mjs';
import { read_workflows, release_anchor } from './ci.mjs';
import { expand_config, read_config, unknown_keys } from './config.mjs';
import { ask_git } from './git.mjs';
import { read_lockfiles } from './lockfiles.mjs';
import { previous_release, release_commit, version_in } from './markers.mjs';
import { check_anchor, check_driver, check_ignored } from './preflight.mjs';
import { compare_versions, format_version, parse_version } from './semver.mjs';
import { read_target_version, resolve_targets, segments_of } from './targets.mjs';
import { fill } from './text.mjs';
import { read_voice } from './voice.mjs';

const finding = (id, severity, message) => ({ id, severity, message });

// What a check of `plan` would refuse, in the words it would use.
function refused_by(id, check) {
  try {
    check();
    return [];
  } catch (err) {
    if (!err.error_type) throw err;
    return [finding(id, 'error', err.message)];
  }
}

// ---------------------------------------------------------------- the version files

// Every version file that can be read, with its `version`, and a finding for each that can't.
function read_files(root, { targets, discover }) {
  const is_there = ({ path }) => existsSync(join(root, path));
  const files = [];
  const findings = [
    ...targets.filter((target) => !is_there(target))
      .map(({ path }) => finding('target-unreadable', 'error', `\`targets\` names ${path}, and there is no such file.`)),
    ...resolve_targets(root, { targets: targets.filter(is_there), discover })
      .flatMap((target) => refused_by('target-unreadable', () => files.push({ ...target, version: read_target_version(target) }))),
  ];
  return { files, findings };
}

function check_agreement(files, first, skew) {
  if (parse_version(first.version) === null) {
    return [finding('target-unreadable', 'error', `${first.rel} holds ${first.version}, which isn't a semantic version.`)];
  }
  const others = files.filter(({ version }) => version !== first.version);
  if (others.length === 0) return [];
  const list = others.map(({ rel, version }) => `${rel} at ${version}`).join(', ');
  return [skew === 'refuse'
    ? finding('targets-disagree', 'error', `${first.rel} is at ${first.version}, and these aren't: ${list}. \`skew\` is "refuse", so a release stops there. \`--repair-skew\` brings them in line.`)
    : finding('targets-disagree', 'warning', `${first.rel} is at ${first.version}, and these aren't: ${list}. The next release brings them in line.`)];
}

// A lockfile follows its manifest, so it only matters where that is a version file.
function check_lockfiles(root, files) {
  const place = ({ key = [] }) => JSON.stringify(segments_of(key));
  const targets_in = (path) => files.filter(({ abs }) => abs === resolve(root, path));
  return read_lockfiles(root)
    .filter(({ manifest }) => targets_in(manifest).length > 0)
    .filter(({ target }) => !targets_in(target.path).some((file) => file.type === 'regex' || place(file) === place(target)))
    .map(({ manifest, target, version }) => finding(
      'lockfile-out-of-step', 'warning',
      `${target.path} repeats the version of ${manifest} (${version} now), and a release would leave it behind. This target keeps it in step: ${JSON.stringify(target)}`,
    ));
}

// ---------------------------------------------------------------- the changelog

const templates_of = ({ heading, initialHeading }) => [heading, ...(initialHeading === null ? [] : [initialHeading])];

function check_heading_style(changelog, { tagName }, newest) {
  if (newest === undefined) return [];
  const written = heading_template(newest);
  if (templates_of(changelog).some((template) => fill(template, { tag: tagName }).trimEnd() === written)) return [];
  return [finding('heading-mismatch', 'warning', `the newest release in ${changelog.path} is headed "${newest}", and \`changelog.heading\` is "${changelog.heading}".`)];
}

// What CI looks for has to find what the engine writes, or a release goes out with notes that
// GitHub made up.
function check_ci_anchor({ changelog, marker }, version, workflows) {
  const values = { version, tag: fill(marker.tagName, { version }), date: '2026-01-02' };
  const anchor = release_anchor(workflows);
  return templates_of(changelog).map((template) => fill(template, values)).flatMap((heading) => {
    const own = refused_by('anchor-mismatch', () => check_anchor(changelog, heading, heading_anchor(changelog, values)));
    if (anchor === null || heading_anchor({ ...changelog, extract: anchor.pattern }, values).test(heading)) return own;
    return [...own, finding('anchor-mismatch', 'error', `${anchor.path} finds a release's notes by \`${anchor.pattern}\`, and this config's heading for ${version} is "${heading}". CI would release it with generated notes and say nothing.`)];
  });
}

// ---------------------------------------------------------------- the releases so far

// Later than any there can be, and a candidate, before which every kind of release counts.
const NEXT = { major: Infinity, minor: 0, patch: 0, pre: ['next'] };

function not_found(sign, found, elsewhere) {
  const [finds, range] = found === null
    ? ['no release', 'the whole history']
    : [`none after ${format_version(found)}`, 'every commit since that one'];
  const advice = elsewhere === null
    ? '`commit`, `legacy` and `tagName` say what a release looks like, and `tagAuthoritative` whether tags count first.'
    : `The tag ${elsewhere} is on a commit that this branch doesn't have, and no setting changes that. Merge the tag if this branch is meant to have every commit behind it.`;
  return finding('previous-release-not-found', 'warning', `${sign}, and \`marker\` finds ${finds}. The next release would take in ${range}. ${advice}`);
}

// The tag, when only a merge would bring its release here. Null when a setting can help
// instead, as with a name that the config doesn't know or a release whose commit was amended
// after the tag, and when the tag's history has nothing in common with this one.
function tag_elsewhere(root, marker, tag) {
  const version = version_in(tag, marker.tagName);
  if (version === null || release_commit(root, marker, version) !== null) return null;
  if (ask_git(root, ['merge-base', 'HEAD', `refs/tags/${tag}`]) === null) return null;
  return ask_git(root, ['tag', '--no-merged', 'HEAD', '--list', tag]) || null;
}

// A repository without a release is fine, and so is a config that finds the last one. In
// between, the next release would take in commits that are out already.
function check_history(root, { marker, changelog }, newest) {
  const found = previous_release(root, marker, NEXT)?.version ?? null;
  const told = newest === undefined ? null : version_in_heading(newest);
  if (told !== null && (found === null || compare_versions(told, found) > 0)) {
    const version = format_version(told);
    const tag = tag_elsewhere(root, marker, fill(marker.tagName, { version }));
    return [not_found(`${changelog.path} has a section for ${version}`, found, tag)];
  }
  const tag = (ask_git(root, ['tag', '--sort=-creatordate']) ?? '').split('\n').find((name) => /\d+\.\d+\.\d+/.test(name));
  return found === null && tag !== undefined ? [not_found(`there is a tag ${tag}`, null, tag_elsewhere(root, marker, tag))] : [];
}

// ---------------------------------------------------------------- release candidates

// The commands that need to be told that a tag is a candidate's, and how they are.
const CI_COMMANDS = [
  ['prerelease-publish', /\b(?:npm|pnpm|yarn|bun) publish\b/, /--tag\b/, 'publishes without `--tag`, so npm would turn a candidate down or make it `latest`'],
  ['prerelease-release', /\bgh release create\b/, /--prerelease\b/, 'creates a GitHub Release without `--prerelease`, so a candidate would become the latest one'],
];

// Files that have a form of their own for a version, which a candidate's doesn't fit.
const STRICT_FILES = [
  [/\.plist$/, 'takes three numbers and nothing else'],
  [/(^|\/)uv\.lock$/, 'is where uv writes 1.2.0-rc.1 as 1.2.0rc1, so `uv lock --check` fails on a candidate'],
];

function check_candidates({ enabled }, files, workflows) {
  if (!enabled) return [];
  return [
    ...CI_COMMANDS.flatMap(([id, command, flag, says]) => workflows
      .filter(({ text }) => command.test(text) && !flag.test(text))
      .map(({ path }) => finding(id, 'error', `${path} ${says}.`))),
    ...STRICT_FILES.flatMap(([name, says]) => files.filter(({ rel }) => name.test(rel))
      .map(({ rel }) => finding('prerelease-version', 'warning', `\`semver.prerelease.enabled\` is on, and ${rel} ${says}.`))),
  ];
}

// ----------------------------------------------------------------

export function diagnose(root) {
  const raw = read_config(root);
  const config = expand_config(raw);
  const { targets, skew, driver, changelog, marker, semver } = config;
  const { files, findings } = read_files(root, config);
  const first = files.find(({ abs }) => abs === resolve(root, targets[0].path));
  const newest = headings_in(read_changelog(root, changelog.path)).find((heading) => version_in_heading(heading) !== null);
  const workflows = read_workflows(root);
  return [
    ...unknown_keys(raw).map((key) => finding('unknown-key', 'warning', `\`${key}\` isn't a key the engine knows, so it does nothing.`)),
    ...refused_by('driver-missing', () => check_driver(root, driver)),
    ...findings,
    ...(first === undefined ? [] : check_agreement(files, first, skew)),
    ...check_lockfiles(root, files),
    ...refused_by('file-ignored', () => check_ignored(root, [...files.map(({ rel }) => rel), changelog.path])),
    ...refused_by('voice-missing', () => read_voice(root, changelog.voice)),
    ...check_heading_style(changelog, marker, newest),
    ...check_ci_anchor(config, first?.version ?? '1.2.3', workflows),
    ...check_history(root, config, newest),
    ...check_candidates(semver.prerelease, files, workflows),
  ];
}
