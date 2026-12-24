import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { UNRELEASED_RE } from './changelog.mjs';
import { CONFIG_REL, NOTES_REL } from './config.mjs';
import { git } from './git.mjs';
import { expand_glob } from './targets.mjs';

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

  return { mode: 'init', root, existing, candidates, markers };
}
