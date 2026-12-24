import { git } from './git.mjs';
import { escape_regex } from './text.mjs';

// Find the SHA of the previous release per the marker convention. Tag-first
// when the tag is authoritative (fascicle: correct even when the tag sits on a
// merge/checkpoint commit), then the commit-message patterns built from
// marker.commit and marker.legacy (dual-convention support keeps the changelog
// range working across a convention migration). Returns null if no prior release.
export function find_previous_release_sha(root, marker) {
  if (marker.tag && marker.tagAuthoritative) {
    try {
      const tag = git(root, ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*.[0-9]*.[0-9]*', 'HEAD'], { quiet: true }).trim();
      if (tag !== '') {
        const sha = git(root, ['rev-list', '-n', '1', tag]).trim();
        if (sha !== '') return sha;
      }
    } catch {
      // no reachable release tag — fall through to commit-message detection
    }
  }
  const templates = [marker.commit, ...marker.legacy];
  const alternatives = templates.map((t) =>
    escape_regex(t).replace(/\\\{version\\\}/g, '[0-9]+\\.[0-9]+\\.[0-9]+'),
  );
  const pattern = `^(${alternatives.join('|')})$`;
  try {
    const out = git(root, ['log', '-E', `--grep=${pattern}`, '-1', '--pretty=%H']);
    const sha = out.trim();
    return sha === '' ? null : sha;
  } catch {
    return null;
  }
}
