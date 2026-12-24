import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const UNRELEASED_RE = /^##\s+\[?unreleased\]?\s*$/i;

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
