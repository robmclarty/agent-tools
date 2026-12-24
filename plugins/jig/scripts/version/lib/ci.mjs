// What a repository's GitHub workflows make of a release's tag.
//
// They are read as text. A YAML parser would be a dependency, and what matters here is shell
// script inside the YAML anyway.

import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expand_glob } from './targets.mjs';

// Every workflow, as its `path` and its `text` without the comments.
export function read_workflows(root) {
  return expand_glob(root, '.github/workflows/*.y*ml').map((file) => ({
    path: relative(root, file),
    text: readFileSync(file, 'utf8').split('\n').filter((line) => !/^\s*#/.test(line)).join('\n'),
  }));
}

// A line that awk is to find, in strings with variables between them:
// `$0 ~ "^## \\[" ver "\\]"`.
const AWK_LINE = /\$0\s*~\s*((?:"(?:[^"\\]|\\.)*"|[A-Za-z_]\w*|[ \t])+)/g;

// Whether an awk variable has the version in it and not the tag. The shell cuts the tag's `v`
// off, as `${TAG#v}`, where it hands the variable over or in a line of its own before that.
function holds_version(name, text) {
  const value_of = (variable) => new RegExp(`\\b${variable}=(\\S+)`).exec(text)?.[1] ?? '';
  const value = value_of(name);
  const from = /\$\{?(\w+)/.exec(value)?.[1];
  return value.includes('#v}') || (from !== undefined && value_of(from).includes('#v}'));
}

// Whether a pattern means to JavaScript what it means to awk. `[[:space:]]` doesn't.
function is_readable(pattern) {
  try {
    return !pattern.includes('[:') && Boolean(new RegExp(pattern));
  } catch {
    return false;
  }
}

// The pattern CI finds a release's notes by, in the terms of `changelog.extract`, and the
// `path` of the workflow. Null when no workflow looks for them in a way that can be read here.
export function release_anchor(workflows) {
  for (const { path, text } of workflows) {
    for (const [, line] of text.matchAll(AWK_LINE)) {
      const pattern = [...line.matchAll(/"((?:[^"\\]|\\.)*)"|(\w+)/g)]
        .map(([, string, name]) => string?.replace(/\\(.)/g, '$1') ?? (holds_version(name, text) ? '{version}' : '{tag}'))
        .join('');
      if (pattern.startsWith('^##') && /\{(version|tag)\}/.test(pattern) && is_readable(pattern)) return { path, pattern };
    }
  }
  return null;
}
