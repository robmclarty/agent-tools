// The files that hold a version: find them, read it, and write the next one.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { CONFIG_REL } from './config.mjs';
import { refuse } from './refusal.mjs';
import { SEMVER_PATTERN } from './semver.mjs';
import { escape_regex } from './text.mjs';

function match_regex_for(template) {
  const [before, after] = template.split('{semver}');
  return new RegExp(`${escape_regex(before)}(${SEMVER_PATTERN})${escape_regex(after)}`);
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

// ---------------------------------------------------------------- json

// The names on the way to a value, for either way of writing a key.
export function segments_of(key) {
  return Array.isArray(key) ? key : key.split('.');
}

// Where the value under a path of keys sits in a JSON text, as `{ start, end }`. The text
// has parsed already, so its tokens are all there is to read. A key given twice counts the
// second time, as it does for JSON.parse.
function locate(text, segments) {
  const at = [];
  const open = [];
  let wants_key = false;
  let found = null;
  for (const { 0: token, index } of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,"]+/g)) {
    if (token === '{' || token === '[') {
      open.push(token);
      at.push(token === '[' ? 0 : null);
      wants_key = token === '{';
    } else if (token === '}' || token === ']') {
      open.pop();
      at.pop();
    } else if (token === ',') {
      wants_key = open.at(-1) === '{';
      if (!wants_key) at[at.length - 1] += 1;
    } else if (token === ':') {
      wants_key = false;
    } else if (wants_key) {
      at[at.length - 1] = JSON.parse(token);
    } else if (at.length === segments.length && at.every((key, i) => String(key) === segments[i])) {
      found = { start: index, end: index + token.length };
    }
  }
  return found;
}

// ---------------------------------------------------------------- read and write

export function read_target_version(target) {
  const text = readFileSync(target.abs, 'utf8');
  if (target.type === 'json') return read_json_version(target, text);
  const m = text.match(match_regex_for(target.match));
  if (!m) {
    refuse('config', `${target.rel} does not contain a line matching \`${target.match}\` — the file declares intent to participate, so silently skipping it would hide skew.`);
  }
  return m[1];
}

function read_json_version({ rel, key }, text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch (err) {
    refuse('config', `${rel} is not valid JSON: ${err.message}`);
  }
  const segments = segments_of(key);
  const version = segments.reduce((o, k) => (o == null ? undefined : o[k]), json);
  if (typeof version !== 'string' || version === '') {
    refuse('config', `${rel} has no version string at \`${segments.join('.')}\`.`);
  }
  return version;
}

// The file's text with the new version in place of the old, and nothing else changed.
export function with_version(target, text, new_version) {
  if (target.type === 'json') {
    const { start, end } = locate(text, segments_of(target.key));
    return `${text.slice(0, start)}${JSON.stringify(new_version)}${text.slice(end)}`;
  }
  const [before, after] = target.match.split('{semver}');
  return text.replace(match_regex_for(target.match), () => `${before}${new_version}${after}`);
}

// Whether writing the new version would change the file.
export function changes_target(target, new_version) {
  const text = readFileSync(target.abs, 'utf8');
  return with_version(target, text, new_version) !== text;
}

// Idempotent rewrite; returns whether the file changed.
export function write_target_version(target, new_version) {
  const text = readFileSync(target.abs, 'utf8');
  const updated = with_version(target, text, new_version);
  if (updated === text) return false;
  writeFileSync(target.abs, updated);
  return true;
}

export function run_driver(root, driver, new_version) {
  let out;
  try {
    out = execFileSync(resolve(root, driver), [new_version], { cwd: root, encoding: 'utf8' });
  } catch (err) {
    refuse('runtime', `driver ${driver} failed (exit ${err.status ?? '?'}):\n${err.stderr ?? err.message}`);
  }
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .map((path) => ({ rel: relative(root, resolve(root, path)), changed: true, skewed: false }));
}
