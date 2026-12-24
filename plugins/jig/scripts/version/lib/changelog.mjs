// The changelog: what a release's heading says, where its section goes, and what CI will find
// of it.
//
// The engine writes everything but the prose. Where that belongs it leaves a marker, one line
// that says which of the two jobs is left. A repository that wants a list of its commits
// instead of prose gets that from the engine as well.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { classify } from './range.mjs';
import { SEMVER_PATTERN, parse_version } from './semver.mjs';
import { escape_regex, fill } from './text.mjs';

export const UNRELEASED_RE = /^##\s+\[?unreleased\]?\s*$/i;
const REFERENCE_RE = /^\[v?([^\]]+)\]:\s/;
const VERSION_RE = new RegExp(SEMVER_PATTERN);

// `draft` stands where the body goes. `review` comes after entries that were written as the
// work went, which somebody has to hold against the commits.
export const MARKERS = { draft: '<!-- version:draft -->', review: '<!-- version:review -->' };

// ---------------------------------------------------------------- the heading

// The heading of a release, from the config's template. `values` hold its `version`, `tag`
// and `date`. The first release can have one of its own.
export function render_heading({ heading, initialHeading }, values, is_first) {
  return fill(is_first && initialHeading !== null ? initialHeading : heading, values);
}

// Every entry's heading, the newest first.
export function headings_in(text) {
  return (text ?? '').split('\n').filter(is_entry);
}

// The version that a heading names, or null.
export function version_in_heading(heading) {
  return parse_version(VERSION_RE.exec(heading)?.[0] ?? '');
}

// The template that a heading was written from: `## [1.2.3] - 2026-01-02` comes from
// `## [{version}] - {date}`.
export function heading_template(heading) {
  return heading.trimEnd().replace(VERSION_RE, '{version}').replace(/\d{4}-\d{2}-\d{2}/, '{date}');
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

// The notes CI takes for a release: what comes after its heading, up to the next one. Null
// when nothing in the file has the heading.
export function extract_section(text, anchor) {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => anchor.test(line));
  if (at === -1) return null;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex(is_entry);
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

// Whether a section has more in it than headings and links.
export function has_text(section) {
  return section.split('\n').some(is_text);
}

// What keeps a section from going out, in words that say what to do about it. A marker in a
// code span is somebody writing about markers.
export function section_problems(text, anchor) {
  const lines = (text ?? '').split('\n');
  const on_lines = (test) => lines.flatMap((line, i) => (test(line) ? [i + 1] : []));
  const markers = on_lines((line) => line.replace(/`[^`]*`/g, '').includes('<!-- version:'));
  const headings = on_lines((line) => anchor.test(line));
  const problems = markers.map((line) => `line ${line} still has a marker: do what it asks for, then take it out`);
  if (headings.length === 0) {
    problems.push("the release's heading is gone: put it back as the plan gave it");
  } else if (headings.length > 1) {
    problems.push(`the release's heading is on lines ${headings.join(' and ')}: keep one`);
  } else if (!has_text(extract_section(text, anchor))) {
    problems.push(`the section on line ${headings[0]} has no text`);
  }
  return problems;
}

// ---------------------------------------------------------------- the section

const is_entry = (line) => line.startsWith('## ');
const is_blank = (line) => line.trim() === '';
const is_text = (line) => !is_blank(line) && !line.startsWith('#') && !REFERENCE_RE.test(line);

function without_trailing_blanks(lines) {
  return lines.slice(0, lines.findLastIndex((line) => !is_blank(line)) + 1);
}

// Where the entries end: at the link references that close the file, or at its last line.
function end_of_entries(lines) {
  let at = lines.length;
  while (at > 0 && (is_blank(lines[at - 1]) || REFERENCE_RE.test(lines[at - 1]))) at -= 1;
  const reference = lines.findIndex((line, i) => i >= at && REFERENCE_RE.test(line));
  return reference === -1 ? lines.length : reference;
}

// The changelog with a release's section in its place. `text` is null when there is no file
// yet, and `body` is null for the model to write. Returns the new `text`, the `line` the
// heading is on, the `marker` that is left in it or null, and the `action`:
//
//   create    the file starts here, with its preamble
//   promote   the first entry was an Unreleased section, and is this release now
//   insert    the section went above the newest release. A candidate goes below an
//             Unreleased section, which waits for the release the candidate is for
export function place_section(text, { heading, kind, body }, { preamble, unreleased }) {
  const drafted = [heading, '', body ?? MARKERS.draft];
  const left = body === null ? MARKERS.draft : null;
  const placed = (action, above, section, below, marker) => ({
    text: [...above, ...section, '', ...below].join('\n'), action, line: above.length + 1, marker,
  });
  const spaced = (above) => (above.length === 0 || is_blank(above.at(-1)) ? above : [...above, '']);

  if (text === null || is_blank(text)) {
    return placed('create', spaced(without_trailing_blanks(preamble.split('\n'))), drafted, [], left);
  }

  const lines = text.split('\n');
  const end = end_of_entries(lines);
  const [first = end, second = end] = lines.flatMap((line, i) => (i < end && is_entry(line) ? [i] : []));
  const is_unreleased = first < end && UNRELEASED_RE.test(lines[first]);
  if (!is_unreleased || kind === 'prerelease') {
    const at = is_unreleased ? second : first;
    return placed('insert', spaced(lines.slice(0, at)), drafted, lines.slice(at), left);
  }

  const above = [...lines.slice(0, first), ...(unreleased.keepEmpty ? [lines[first], ''] : [])];
  const written = without_trailing_blanks(lines.slice(first + 1, second));
  return written.some(is_text)
    ? placed('promote', above, [heading, ...written, '', MARKERS.review], lines.slice(second), MARKERS.review)
    : placed('promote', above, drafted, lines.slice(second), left);
}

// ---------------------------------------------------------------- the body

function bullet({ subject, body, breaking }) {
  const { summary } = classify(subject, body);
  return `${breaking ? '**Breaking:** ' : ''}${summary.slice(0, 1).toUpperCase()}${summary.slice(1)}`;
}

// A body that is the commits themselves, for a repository that wants a list and no prose. One
// bullet for each, oldest first, without its type and scope. A repository without sections
// gets the features first, then the fixes, then the rest.
export function list_commits(commits, { sections, sectionStyle }) {
  const all = [...commits].reverse();
  if (sectionStyle === 'none' || sections.length === 0) {
    const kind = ({ type }) => (type === 'feat' || type === 'fix' ? type : 'rest');
    return ['feat', 'fix', 'rest'].flatMap((each) => all.filter((commit) => kind(commit) === each))
      .map((commit) => `- ${bullet(commit)}`).join('\n');
  }
  const elsewhere = sections.includes('Changed') ? 'Changed' : sections.at(-1);
  const groups = sections
    .map((section) => [section, all.filter(({ section_hint }) => (section_hint ?? elsewhere) === section)])
    .filter(([, members]) => members.length > 0);
  if (sectionStyle === 'labels') {
    return groups.flatMap(([section, members]) => members.map((commit) => `- **${section}:** ${bullet(commit)}`)).join('\n');
  }
  return groups.map(([section, members]) => `### ${section}\n\n${members.map((commit) => `- ${bullet(commit)}`).join('\n')}`).join('\n\n');
}

// ---------------------------------------------------------------- link references

// A link reference for the release, above the last one's, or at the end as the first.
export function add_reference(text, version, url) {
  const lines = text.split('\n');
  const reference = `[${version}]: ${url}`;
  const from = end_of_entries(lines);
  const at = lines.findIndex((line, i) => i >= from && parse_version(REFERENCE_RE.exec(line)?.[1] ?? '') !== null);
  if (at !== -1) return [...lines.slice(0, at), reference, ...lines.slice(at)].join('\n');
  const above = without_trailing_blanks(lines);
  return [...above, ...(REFERENCE_RE.test(above.at(-1)) ? [] : ['']), reference, ''].join('\n');
}

// ---------------------------------------------------------------- the file

// Null when there is no file.
export function read_changelog(root, path) {
  const file = join(root, path);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

export function write_changelog(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}
