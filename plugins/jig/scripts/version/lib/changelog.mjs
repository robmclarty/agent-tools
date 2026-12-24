import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { escape_regex, fill } from './text.mjs';

export const UNRELEASED_RE = /^##\s+\[?unreleased\]?\s*$/i;

// The heading of a release, from the config's template. `values` hold its `version`, `tag`
// and `date`. The first release can have one of its own.
export function render_heading({ heading, initialHeading }, values, is_first) {
  return fill(is_first && initialHeading !== null ? initialHeading : heading, values);
}

// Today, by the calendar the config names.
export function today({ date }, now = new Date()) {
  if (date === 'utc') return now.toISOString().slice(0, 10);
  const two = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

// What CI looks for to find a release's notes: `changelog.extract`, or else the heading up to
// its date. A version that ends the text has to end there in the file too, or 1.2.3 would
// find 1.2.30 and 1.2.3-rc.1.
export function heading_anchor({ heading, extract }, { version, tag }) {
  if (extract !== null) {
    return new RegExp(fill(extract, { version: escape_regex(version), tag: escape_regex(tag) }));
  }
  const text = fill(heading.split('{date}')[0].trimEnd(), { version, tag });
  return new RegExp(`^${escape_regex(text)}${/[0-9A-Za-z]$/.test(text) ? '(?![0-9A-Za-z.+-])' : ''}`);
}

// The changelog's state as the skill needs it. `unreleased` is non-null when
// the first `##` heading is an Unreleased section: its 1-based `line`, the
// `heading` as written, and `has_entries`, true when the section holds any
// text besides blank lines and `###` subheadings.
export function read_changelog(root, changelog) {
  const abs = join(root, changelog.path);
  if (!existsSync(abs)) return { path: changelog.path, exists: false, unreleased: null };
  const lines = readFileSync(abs, 'utf8').split('\n');
  const first = lines.findIndex((l) => l.startsWith('## '));
  if (first === -1 || !UNRELEASED_RE.test(lines[first])) {
    return { path: changelog.path, exists: true, unreleased: null };
  }
  const rest = lines.slice(first + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  const body = end === -1 ? rest : rest.slice(0, end);
  return {
    path: changelog.path,
    exists: true,
    unreleased: {
      line: first + 1,
      heading: lines[first],
      has_entries: body.some((l) => l.trim() !== '' && !l.startsWith('#')),
    },
  };
}
