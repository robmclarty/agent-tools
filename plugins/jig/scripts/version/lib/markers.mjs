// Which release came before this one, and so where its commits start.
//
// A release leaves a commit with a known subject, a tag, or both. Each is read back through
// the template that wrote it, and the newest by version wins. `git describe` would do for a
// line of plain releases, but its glob also matches a release candidate's tag, and a final
// release has to look past its own candidates.

import { ask_git, git } from './git.mjs';
import { compare_versions, is_prerelease, parse_version } from './semver.mjs';

// The version a tag or subject holds, or null when it isn't one of this template's.
export function version_in(text, template) {
  const at = template.indexOf('{version}');
  const before = template.slice(0, at);
  const after = template.slice(at + '{version}'.length);
  if (text.length < before.length + after.length) return null;
  if (!text.startsWith(before) || !text.endsWith(after)) return null;
  return parse_version(text.slice(before.length, text.length - after.length));
}

// The version whose release this subject marks, under today's convention or an older one.
export function release_in(subject, marker) {
  for (const template of [marker.commit, ...marker.legacy]) {
    const version = version_in(subject, template);
    if (version !== null) return version;
  }
  return null;
}

function tagged_releases(root, marker, where = ['--merged', 'HEAD']) {
  const tags = ask_git(root, ['tag', ...where]) ?? '';
  return tags.split('\n')
    .map((tag) => ({ kind: 'tag', ref: `refs/tags/${tag}`, version: version_in(tag, marker.tagName) }))
    .filter(({ version }) => version !== null);
}

function committed_releases(root, marker) {
  const log = ask_git(root, ['log', '--no-show-signature', '--format=%H %s']) ?? '';
  return log.split('\n')
    .map((line) => {
      const [sha, ...subject] = line.split(' ');
      return { kind: 'commit', ref: sha, version: release_in(subject.join(' '), marker) };
    })
    .filter(({ version }) => version !== null);
}

// Whether anything was released here yet. A tag tells of a release on any branch.
export function has_release(root, marker) {
  return committed_releases(root, marker).length > 0 || tagged_releases(root, marker, []).length > 0;
}

// The newest commit that marks the release of `version`, or null when none does.
export function release_commit(root, marker, version) {
  return committed_releases(root, marker).find((each) => compare_versions(each.version, version) === 0)?.ref ?? null;
}

// The newest release before `next`, as `{ sha, kind, version }`, or null when there is none.
// `kind` says what showed it, a `tag` or a `commit`. Before a candidate that's a release of
// any kind. Before a final release it's the last final one, so that its commits cover the
// candidates as well.
//
// `marker.tagAuthoritative` says which of the two to trust. The other is only looked at when
// the first finds nothing.
export function previous_release(root, marker, next) {
  const sources = marker.tag && marker.tagAuthoritative
    ? [tagged_releases, committed_releases]
    : [committed_releases, tagged_releases];
  for (const source of sources) {
    const [newest] = source(root, marker)
      .filter(({ version }) => compare_versions(version, next) < 0)
      .filter(({ version }) => is_prerelease(next) || !is_prerelease(version))
      .sort((a, b) => compare_versions(b.version, a.version));
    if (newest) {
      const sha = git(root, ['rev-parse', `${newest.ref}^{commit}`]).trim();
      return { sha, kind: newest.kind, version: newest.version };
    }
  }
  return null;
}
