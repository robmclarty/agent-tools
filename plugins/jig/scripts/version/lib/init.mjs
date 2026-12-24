import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  UNRELEASED_RE, extract_section, has_text, heading_template, headings_in, read_changelog, version_in_heading,
} from './changelog.mjs';
import { read_workflows, release_anchor } from './ci.mjs';
import { CONFIG_REL, NOTES_REL } from './config.mjs';
import { git } from './git.mjs';
import { read_lockfiles } from './lockfiles.mjs';
import { SEMVER_PATTERN } from './semver.mjs';
import { expand_glob } from './targets.mjs';
import { read_voice } from './voice.mjs';

function read_json_quiet(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function last_commit_matching(root, pattern) {
  try {
    const out = git(root, ['log', '-E', `--grep=${pattern}`, '-1', '--pretty=%H %s']).trim();
    return out === '' ? null : out;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- versions outside JSON

// What stands before a version in these files, and after it. A target needs both, word for
// word, and a literal may hold a line break.
const PLIST_VERSION = new RegExp(`(<key>CFBundleShortVersionString</key>\\s*<string>)(${SEMVER_PATTERN})(</string>)`);
// With the line above it, or the version of a table further up would do as well. A literal
// that stops fitting is refused, and one that fits the wrong line isn't.
const PROJECT_VERSION = new RegExp(`^(.*\\nversion\\s*=\\s*")(${SEMVER_PATTERN})(")`, 'm');

function literal_in(text, pattern) {
  const [, before, version, after] = pattern.exec(text) ?? [];
  return version === undefined ? null : { version, match: `${before}{semver}${after}` };
}

// Some keep a pyproject.toml for their tools alone, without a `[project]` in it.
function pyproject_version(root) {
  if (!existsSync(join(root, 'pyproject.toml'))) return null;
  const tables = readFileSync(join(root, 'pyproject.toml'), 'utf8').split(/^(?=\[)/m);
  return literal_in(tables.find((table) => table.startsWith('[project]')) ?? '', PROJECT_VERSION);
}

// An app's Info.plist can be anywhere, and most plists are something else.
function plist_versions(root) {
  const plists = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.plist']);
  return plists.split('\0').filter((rel) => rel !== '' && existsSync(join(root, rel))).flatMap((rel) => {
    const literal = literal_in(readFileSync(join(root, rel), 'utf8'), PLIST_VERSION);
    return literal === null ? [] : [{ rel, ...literal }];
  });
}

// ---------------------------------------------------------------- the changelog

// The templates that this changelog's headings were written from. `initial_heading` is for a
// first release that has words where the later ones have a date, like `initial release`. A date
// may come after them.
function infer_headings(headings) {
  const templates = headings.filter((heading) => version_in_heading(heading) !== null).map(heading_template);
  if (templates.length === 0) return { heading: null, initial_heading: null };
  const first = templates.at(-1);
  const dated = first.replace(/^(.*\{version\}\]?\s+\S\s+)[^{]+(?:\{date\}.?)?$/, '$1{date}');
  const heading = templates.length > 1 ? templates[0] : dated;
  return { heading, initial_heading: dated !== first && dated === heading ? first : null };
}

function describe_changelog(root) {
  const text = read_changelog(root, 'CHANGELOG.md') ?? '';
  const headings = headings_in(text);
  const is_open = headings.length > 0 && UNRELEASED_RE.test(headings[0]);
  return {
    ...infer_headings(headings),
    unreleased: is_open ? (has_text(extract_section(text, UNRELEASED_RE)) ? 'entries' : 'empty') : null,
    anchor: release_anchor(read_workflows(root)),
  };
}

// ----------------------------------------------------------------

// Look the repository over for a config: what's there already, where versions live, and which
// release conventions its history shows. Reads only.
export function detect_repo(root) {
  const existing = {
    config: existsSync(join(root, CONFIG_REL))
      ? (read_json_quiet(join(root, CONFIG_REL)) ? 'valid' : 'invalid')
      : null,
    notes: existsSync(join(root, NOTES_REL)) ? NOTES_REL : null,
    bespoke_skill: existsSync(join(root, '.claude/skills/version/SKILL.md'))
      ? '.claude/skills/version/SKILL.md'
      : null,
    changelog: null,
  };
  if (existsSync(join(root, 'CHANGELOG.md'))) {
    const headings = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('## '));
    existing.changelog = {
      path: 'CHANGELOG.md',
      first_heading: headings[0] ?? null,
      // An Unreleased section says nothing about the release heading style,
      // so style inference reads the first heading that isn't one.
      first_release_heading: headings.find((l) => !UNRELEASED_RE.test(l)) ?? null,
      unreleased: headings.length > 0 && UNRELEASED_RE.test(headings[0]),
    };
  }

  const pkg = read_json_quiet(join(root, 'package.json'));
  const plugin = read_json_quiet(join(root, '.claude-plugin/plugin.json'));
  const marketplace = read_json_quiet(join(root, '.claude-plugin/marketplace.json'));
  const candidates = {
    package_json: pkg ? { version: pkg.version ?? null, workspaces: pkg.workspaces ?? null } : null,
    plugin_json: plugin ? { version: plugin.version ?? null } : null,
    marketplace_json: marketplace ? { metadata_version: marketplace.metadata?.version ?? null } : null,
    package_manifests: expand_glob(root, 'packages/*/package.json').map((abs) => ({
      rel: abs.slice(root.length + 1),
      version: read_json_quiet(abs)?.version ?? null,
    })),
    version_ts: expand_glob(root, 'packages/*/src/version.ts')
      .map((abs) => abs.slice(root.length + 1)),
    version_constants: [],
    pyproject: pyproject_version(root),
    info_plists: plist_versions(root),
  };
  // Version constants in source files (e.g. Odin `VERSION :: "1.2.3"`,
  // Python `__version__ = "1.2.3"`). Shallow scan: repo root and src/ only.
  const constant_res = [
    /^\s*\w*VERSION\w*\s*::\s*"(\d+\.\d+\.\d+)"/,
    /^__version__\s*=\s*["'](\d+\.\d+\.\d+)["']/,
    /^\s*export\s+const\s+version\s*=\s*['"](\d+\.\d+\.\d+)['"]/,
  ];
  for (const dir of [root, join(root, 'src')]) {
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries.sort()) {
      if (!/\.(odin|py|ts|zig|c|h)$/.test(name)) continue;
      const abs = join(dir, name);
      let text;
      try {
        if (!statSync(abs).isFile()) continue;
        text = readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      for (const line of text.split('\n')) {
        if (constant_res.some((re) => re.test(line))) {
          candidates.version_constants.push({ rel: abs.slice(root.length + 1), line: line.trim() });
          break;
        }
      }
    }
  }

  let last_tag = null;
  try {
    last_tag = git(root, ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'], { quiet: true }).trim() || null;
  } catch {
    // no tags
  }
  let has_remote = false;
  try {
    has_remote = git(root, ['remote']).trim() !== '';
  } catch {
    // not fatal
  }
  const markers = {
    last_v_tag: last_tag,
    last_v_commit: last_commit_matching(root, '^v[0-9]+\\.[0-9]+\\.[0-9]+$'),
    last_chore_release: last_commit_matching(root, '^chore: release [0-9]+\\.[0-9]+\\.[0-9]+$'),
    last_chore_bump: last_commit_matching(root, '^chore: bump version to [0-9]+\\.[0-9]+\\.[0-9]+$'),
    has_remote,
  };

  return {
    mode: 'init',
    root,
    existing,
    candidates,
    markers,
    changelog: describe_changelog(root),
    lockfiles: read_lockfiles(root),
    voice: read_voice(root, null).source,
  };
}
