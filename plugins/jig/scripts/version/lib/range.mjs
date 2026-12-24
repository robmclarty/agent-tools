// The commits a release is made of, read and sorted for whoever writes the changelog.

import { git } from './git.mjs';
import { release_in } from './markers.mjs';

// Where a conventional commit's change usually belongs. A type that isn't here has no hint,
// and neither has one whose section the repository doesn't use.
const SECTIONS = {
  feat: 'Added',
  fix: 'Fixed',
  perf: 'Changed',
  refactor: 'Internal',
  revert: 'Changed',
  build: 'Internal',
  chore: 'Internal',
  ci: 'Internal',
  docs: 'Internal',
  style: 'Internal',
  test: 'Internal',
};

const CONVENTIONAL_RE = /^(\w+)(?:\(([^()]*)\))?(!)?: +(\S.*)$/;
// The convention is a line that starts with `BREAKING CHANGE: `. People also write it in
// lower case, for several changes at once, in bold and in lists. A template can have a line
// for it as well, and one that is answered with "none" says the opposite.
const BREAKING_RE = /^[ \t*_+-]*breaking(?:[ -]changes?)?[*_]*:[*_]*(?!\s*(?:none|no|n\/a|false)[*_.]*\s*$)(?:\s|$)/im;

// A release's commits land in the model's context, so there is a limit: this much of one
// commit's body, and this much for the list. Every cut is reported, and `git show` has the
// rest.
const BODY_LIMIT = 1500;
const LIST_LIMIT = 40 * 1024;

// A subject and a body as `{ type, scope, breaking, summary }`. `type` is null for a subject
// that isn't conventional.
export function classify(subject, body) {
  const m = CONVENTIONAL_RE.exec(subject);
  const breaking = Boolean(m?.[3]) || BREAKING_RE.test(subject) || BREAKING_RE.test(body);
  return m
    ? { type: m[1].toLowerCase(), scope: m[2] ?? null, breaking, summary: m[4] }
    : { type: null, scope: null, breaking, summary: subject };
}

function section_for(type, { range, changelog }) {
  const section = { ...SECTIONS, ...range.typeMap }[type] ?? null;
  return changelog.sections.includes(section) ? section : null;
}

function read_log(root, since) {
  const log = git(root, ['log', '-z', '--no-merges', '--no-show-signature', '--format=%h%n%s%n%b', since === null ? 'HEAD' : `${since}..HEAD`]);
  return log.split('\0').filter((entry) => entry.trim() !== '').map((entry) => {
    const [sha, subject, ...body] = entry.split('\n');
    return { sha, subject, body: body.join('\n').trim() };
  });
}

// The commits after `since`, or all of them when it's null, newest first and without merges,
// releases and whatever `range.exclude` keeps out. `excluded` counts that last kind. A commit
// that breaks something always stays.
export function read_range(root, since, config) {
  const exclude = config.range.exclude.map((source) => new RegExp(source));
  const commits = read_log(root, since)
    .filter(({ subject }) => release_in(subject, config.marker) === null)
    .map(({ sha, subject, body }) => {
      const { type, scope, breaking } = classify(subject, body);
      return { sha, type, scope, breaking, subject, body: config.range.bodies ? body : '', section_hint: section_for(type, config) };
    });
  const kept = commits.filter(({ subject, breaking }) => breaking || !exclude.some((re) => re.test(subject)));
  return { commits: kept, excluded: commits.length - kept.length };
}

const size = (value) => Buffer.byteLength(JSON.stringify(value));

// The same commits within the limits. Subjects come first, since a change nobody lists is one
// nobody reads about, and what room they leave goes to bodies, newest first. `truncated` says
// that something was cut and `omitted` counts the commits that found no room at all.
export function fit_range(commits) {
  let room = LIST_LIMIT;
  const listed = [];
  for (const commit of commits) {
    room -= size({ ...commit, body: '' });
    if (room < 0) break;
    listed.push(commit);
  }
  const fitted = [];
  for (const commit of listed) {
    const body = commit.body.slice(0, BODY_LIMIT);
    const fits = size(body) <= room;
    if (fits) room -= size(body);
    fitted.push({ ...commit, body: fits ? body : '' });
  }
  const omitted = commits.length - fitted.length;
  const truncated = omitted > 0 || fitted.some(({ body }, i) => body !== listed[i].body);
  return { omitted, truncated, commits: fitted };
}
