// Semantic Versioning 2.0: parse a version, rank two, and work out the next one.
// Written out here because the plugin has no dependencies.

// The grammar from semver.org, without its anchors, so a version file's literal can hold it.
const CORE = '(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)';
// Letters are tried first, or `0a` would be read as `0` where nothing has to follow.
const ID = '(?:\\d*[a-zA-Z-][0-9a-zA-Z-]*|0|[1-9]\\d*)';
const PRE = `${ID}(?:\\.${ID})*`;
const BUILD = '[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*';
export const SEMVER_PATTERN = `${CORE}(?:-${PRE})?(?:\\+${BUILD})?`;

const SEMVER_RE = new RegExp(`^(${CORE})(?:-(${PRE}))?(?:\\+(${BUILD}))?$`);
const BUMPS = ['major', 'minor', 'patch'];

// `{ major, minor, patch, pre }`, where `pre` lists the prerelease identifiers and a numeric
// one is a number. Null when the text isn't a version. Build metadata is read and dropped:
// it has no rank, and a release starts without any.
export function parse_version(text) {
  const m = SEMVER_RE.exec(text);
  if (!m) return null;
  const [major, minor, patch] = m[1].split('.').map(Number);
  const pre = m[2] === undefined ? [] : m[2].split('.').map((id) => (/^\d+$/.test(id) ? Number(id) : id));
  return { major, minor, patch, pre };
}

export function format_version({ major, minor, patch, pre }) {
  return `${major}.${minor}.${patch}${pre.length > 0 ? `-${pre.join('.')}` : ''}`;
}

export function is_prerelease(version) {
  return version.pre.length > 0;
}

// Below zero when `a` comes before `b`, above when it comes after, by the rules of §11.
export function compare_versions(a, b) {
  for (const part of BUMPS) if (a[part] !== b[part]) return a[part] - b[part];
  // A version comes after its own prereleases.
  if (a.pre.length === 0 || b.pre.length === 0) return b.pre.length - a.pre.length;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i += 1) {
    const order = compare_identifiers(a.pre[i], b.pre[i]);
    if (order !== 0) return order;
  }
  return a.pre.length - b.pre.length;
}

// Numbers rank as numbers and before words, words by their characters.
function compare_identifiers(a, b) {
  if (a === b) return 0;
  if (typeof a !== typeof b) return typeof a === 'number' ? -1 : 1;
  return a < b ? -1 : 1;
}

// How far one release is from another: the first of major, minor and patch that differs.
export function step_between(from, to) {
  return BUMPS.find((part) => from[part] !== to[part]) ?? null;
}

// Whether a step is at least as large as another.
export function is_enough(step, required) {
  return BUMPS.indexOf(step) <= BUMPS.indexOf(required);
}

function bump(version, type) {
  const { major, minor, patch } = version;
  if (type === 'major') return { major: major + 1, minor: 0, patch: 0, pre: [] };
  if (type === 'minor') return { major, minor: minor + 1, patch: 0, pre: [] };
  return { major, minor, patch: patch + 1, pre: [] };
}

// The candidate after this one: its last number goes up, or `start` is added when it has none.
function advance(pre, start) {
  const last = pre.findLastIndex((id) => typeof id === 'number');
  return last === -1 ? [...pre, start] : pre.map((id, i) => (i === last ? id + 1 : id));
}

// What a request makes of the current version: `{ version }`, or `{ error }` with the reason
// it can't. A request is one of
//   { bump: 'patch' | 'minor' | 'major' }              the next release
//   { bump: 'patch' | 'minor' | 'major', pre: 'rc' }   the first candidate for it
//   { pre: null | 'rc' }                               the next candidate, or one further on
//   { release: true }                                  the release the candidates were for
//   { exact: '1.4.0' }                                 that version
// `ids` are the prerelease names a repository uses and `start` the number of the first.
export function next_version(current, request, { ids, start }) {
  const now = parse_version(current);
  if (now === null) return { error: `the current version, ${current}, isn't a semantic version.` };
  if (request.pre && !ids.includes(request.pre)) {
    return { error: `unknown prerelease name: ${request.pre} (expected ${ids.join('|')}).` };
  }
  const result = apply(now, request, { ids, start });
  if (result.error) return result;
  if (compare_versions(result, now) <= 0) {
    return { error: `${format_version(result)} doesn't come after ${current}.` };
  }
  return { version: format_version(result) };
}

function apply(now, request, { ids, start }) {
  const current = format_version(now);
  if (request.exact) {
    return parse_version(request.exact) ?? { error: `${request.exact} isn't a semantic version.` };
  }
  if (request.bump && request.pre) return { ...bump(now, request.bump), pre: [request.pre, start] };
  if (request.bump) {
    if (is_prerelease(now)) return { error: `${current} is a prerelease: use \`release\` to finish it or \`pre\` for the next one.` };
    return bump(now, request.bump);
  }
  if (!is_prerelease(now)) {
    return { error: `${current} isn't a prerelease: ${request.release ? 'there is nothing to finish' : `start one with \`minor --pre ${ids.at(-1)}\``}.` };
  }
  if (request.release) return { ...now, pre: [] };
  const same = request.pre === null || request.pre === now.pre[0];
  return { ...now, pre: same ? advance(now.pre, start) : [request.pre, start] };
}
