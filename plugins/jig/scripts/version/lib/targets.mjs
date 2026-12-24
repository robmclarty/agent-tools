import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CONFIG_REL } from './config.mjs';
import { refuse } from './refusal.mjs';
import { escape_regex } from './text.mjs';

const SEMVER_CAPTURE = '(\\d+\\.\\d+\\.\\d+)';

function match_regex_for(template) {
  const [before, after] = template.split('{semver}');
  return new RegExp(escape_regex(before) + SEMVER_CAPTURE + escape_regex(after));
}

// Minimal glob: `*` matches within a path segment; no `**`. Enough for
// patterns like `packages/*/package.json` and `packages/*/src/version.ts`.
export function expand_glob(root, pattern) {
  let candidates = [root];
  for (const segment of pattern.split('/')) {
    const next = [];
    if (segment.includes('*')) {
      const seg_re = new RegExp(`^${escape_regex(segment).replace(/\\\*/g, '[^/]*')}$`);
      for (const dir of candidates) {
        let entries;
        try {
          entries = readdirSync(dir);
        } catch {
          continue;
        }
        for (const name of entries.sort()) {
          if (seg_re.test(name)) next.push(join(dir, name));
        }
      }
    } else {
      for (const dir of candidates) {
        const p = join(dir, segment);
        if (existsSync(p)) next.push(p);
      }
    }
    candidates = next;
  }
  return candidates.filter((p) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  });
}

export function resolve_targets(root, config) {
  const resolved = [];
  const seen = new Set();
  config.targets.forEach((t, i) => {
    const abs = resolve(root, t.path);
    if (!existsSync(abs)) {
      refuse('config', `target file not found: ${t.path} — fix \`targets\` in ${CONFIG_REL} or create the file.`);
    }
    resolved.push({ ...t, abs, rel: t.path, authoritative: i === 0 });
    seen.add(abs);
  });
  for (const rule of config.discover) {
    for (const abs of expand_glob(root, rule.glob)) {
      if (seen.has(abs)) continue;
      seen.add(abs);
      const rel = abs.slice(root.length + 1);
      resolved.push({ type: rule.type, key: rule.key, match: rule.match, abs, rel, authoritative: false });
    }
  }
  return resolved;
}

function get_dot_path(obj, key) {
  return key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function set_dot_path(obj, key, value) {
  const parts = key.split('.');
  const last = parts.pop();
  const parent = parts.reduce((o, k) => (o == null ? undefined : o[k]), obj);
  if (parent == null || typeof parent !== 'object') {
    throw new Error(`dot-path \`${key}\` does not resolve to an object`);
  }
  parent[last] = value;
}

function detect_indent(text) {
  const m = text.match(/^([ \t]+)"/m);
  return m ? m[1] : 2;
}

export function read_target_version(target) {
  const text = readFileSync(target.abs, 'utf8');
  if (target.type === 'json') {
    const version = get_dot_path(JSON.parse(text), target.key);
    if (typeof version !== 'string' || version.length === 0) {
      throw new Error(`${target.rel} has no version string at \`${target.key}\``);
    }
    return version;
  }
  const m = text.match(match_regex_for(target.match));
  if (!m) {
    throw new Error(`${target.rel} does not contain a line matching \`${target.match}\` — the file declares intent to participate, so silently skipping it would hide skew.`);
  }
  return m[1];
}

// Idempotent rewrite; returns whether the file changed.
export function write_target_version(target, new_version) {
  const text = readFileSync(target.abs, 'utf8');
  if (target.type === 'json') {
    const obj = JSON.parse(text);
    if (get_dot_path(obj, target.key) === new_version) return false;
    set_dot_path(obj, target.key, new_version);
    const trailing = text.endsWith('\n') ? '\n' : '';
    writeFileSync(target.abs, `${JSON.stringify(obj, null, detect_indent(text))}${trailing}`);
    return true;
  }
  const re = match_regex_for(target.match);
  const m = text.match(re);
  if (!m) {
    throw new Error(`${target.rel} does not contain a line matching \`${target.match}\``);
  }
  if (m[1] === new_version) return false;
  const updated = text.replace(re, (whole, current) => whole.replace(current, new_version));
  writeFileSync(target.abs, updated);
  return true;
}

export function run_driver(root, driver, new_version) {
  const abs = resolve(root, driver);
  if (!existsSync(abs)) {
    refuse('config', `driver script not found: ${driver}`);
  }
  let out;
  try {
    out = execFileSync(abs, [new_version], { cwd: root, encoding: 'utf8' });
  } catch (err) {
    refuse('runtime', `driver ${driver} failed (exit ${err.status ?? '?'}):\n${err.stderr ?? err.message}`);
  }
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .map((rel) => ({ rel, kind: 'driver', changed: true, skewed: false }));
}
