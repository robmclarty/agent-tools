// The second half of a release, once its section is written: check it, run the repository's
// own check, and make the commit and the tag. Or call the release off. A release that was
// committed by hand has only its tag missing, and `tag_only` makes that.
//
// `finish` can be run again after anything but a red check. It goes by what the repository
// holds and not by how far it got, so a run that was cut off is finished by the next one.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extract_section, heading_anchor, read_changelog, section_problems, today } from './changelog.mjs';
import { load_config } from './config.mjs';
import { ask_git, attempt_git, current_branch, git, staged_paths, tail } from './git.mjs';
import { has_release, release_commit } from './markers.mjs';
import { check_branch, check_prerelease, check_remote, check_tag, check_tree, check_versions } from './preflight.mjs';
import { parts_to_push, push_ahead } from './push.mjs';
import { refuse } from './refusal.mjs';
import { is_prerelease, parse_version } from './semver.mjs';
import { read_state, sort_changes, undo_release, write_state } from './state.mjs';
import { escape_regex, fill } from './text.mjs';

const list = (lines) => lines.map((line) => `  ${line}`).join('\n');

// The release commit, or null while there is none. A run that was cut off right after it, and
// somebody who made it by hand, leave one that isn't recorded.
function committed_sha(root, { sha, head, subject }) {
  if (sha !== undefined) return sha;
  const [now, parent, says] = git(root, ['log', '-1', '--no-show-signature', '--format=%H%n%P%n%s']).split('\n');
  return parent === head && says === subject ? now : null;
}

// A plan is for one commit, on one branch.
function check_place(root, { head, branch }) {
  const [now, says] = git(root, ['log', '-1', '--no-show-signature', '--format=%H%n%s']).split('\n');
  if (now !== head) {
    refuse('head_moved', `the release was planned on ${head.slice(0, 9)}, and HEAD is ${now.slice(0, 9)} "${says}" now. Call \`abort\`, and then it can be planned again.`);
  }
  const here = current_branch(root);
  if (here !== branch) {
    const name = (each) => (each === null ? 'a detached HEAD' : `\`${each}\``);
    refuse('head_moved', `the release was planned on ${name(branch)}, and this is ${name(here)} now. Switch back and call \`finish\` again, or call \`abort\`.`);
  }
}

// Somebody can make the tag after the plan too, and once there's a commit it's late to hear it.
function check_tag_free(root, { tag }) {
  if (tag !== null) check_tag(root, tag, ' Nothing is committed. `finish` goes on once that tag is gone, and `abort` calls the release off.');
}

// What each of these files holds, byte for byte, or null for one that isn't there.
function contents_of(root, paths) {
  return paths.map((path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'latin1') : null));
}

// The check can take minutes, and others may be at work here meanwhile. What they stage, or
// change in the release's own files, would go out with it, and nobody has looked at that. What
// the check itself leaves behind isn't staged, and stays out.
function check_unmoved(root, own, before) {
  const now = contents_of(root, own);
  const moved = [
    ...own.filter((_, i) => now[i] !== before[i]).map((path) => `${path} has changed`),
    ...staged_paths(root).filter((path) => !own.includes(path)).map((path) => `${path} is staged`),
  ];
  if (moved.length === 0) return;
  refuse('dirty_tree', `this happened while the check ran, and would have gone out with the release:\n${list(moved)}\nNothing is committed. Look at it, and call \`finish\` again once only the release is left.`);
}

function run_check(root, command) {
  const { status, signal, stdout } = spawnSync('sh', ['-c', `exec 2>&1\n${command}`], {
    cwd: root, encoding: 'utf8', maxBuffer: Infinity, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return status === 0 ? null : { exit: status ?? signal, tail: tail(stdout) };
}

// Commit the release's files and nothing else. Returns why not, or null when it's done.
function commit_release(root, state, { changelog, verify }, anchor) {
  check_place(root, state);
  check_tag_free(root, state);
  const { own, strays } = sort_changes(root, state);
  if (strays.length > 0) {
    refuse('dirty_tree', `a release commit must contain only the release, and these changes aren't part of it:\n${list(strays)}`);
  }
  const lost = state.paths.filter((path) => !own.includes(path));
  if (lost.length > 0) {
    refuse('no_plan', `these files don't have the release's changes in them, so it can't be finished:\n${list(lost)}\n\`abort\` puts the rest back, and then it can be planned again.`);
  }
  const problems = section_problems(read_changelog(root, changelog.path), anchor);
  if (problems.length > 0) return { mode: 'invalid_changelog', problems };

  if (verify !== null) {
    const before = contents_of(root, own);
    const failure = run_check(root, verify);
    if (failure === null && committed_sha(root, state) !== null) return null; // another call was faster
    check_place(root, state);
    if (failure !== null) {
      undo_release(root, state);
      return { mode: 'verify_failed', command: verify, ...failure };
    }
    check_unmoved(root, own, before);
    check_tag_free(root, state);
  }

  git(root, ['--literal-pathspecs', 'add', '--', ...own]);
  const output = attempt_git(root, ['commit', '-q', '-m', state.subject]);
  return output === null ? null : { mode: 'commit_failed', output };
}

// `again` is the call that makes the tag once nothing is in its way any more.
function make_tag(root, { tag, sha }, again) {
  if (tag === null) return;
  const commit = ask_git(root, ['rev-parse', '--verify', '-q', `refs/tags/${tag}^{commit}`]);
  if (commit === sha) return;
  if (commit !== null) {
    refuse('tag_exists', `the release is committed as ${sha.slice(0, 9)}, and the tag ${tag} is on ${commit.slice(0, 9)} already. Once that one is gone, ${again} makes it.`);
  }
  const output = attempt_git(root, ['tag', '-a', tag, '-m', tag, sha]);
  if (output !== null) {
    refuse('runtime', `the release is committed as ${sha.slice(0, 9)}, and git couldn't make the tag ${tag}:\n${output}\nOnce that is settled, ${again} makes it.`);
  }
}

// What the config's templates take for a release.
function values_for(version, date, { tagName }) {
  return { version, tag: fill(tagName, { version }), date };
}

// The notes that CI will find in a commit, or null when its changelog has none for this release.
function notes_in(root, sha, changelog, values) {
  return extract_section(ask_git(root, ['show', `${sha}:${changelog.path}`]) ?? '', heading_anchor(changelog, values));
}

// What there is to say of a release that is committed and tagged, and what `push` will do.
function release_facts(root, state, { publish, changelog }, values) {
  const { sha, tag } = state;
  return {
    sha,
    tag,
    section: notes_in(root, sha, changelog, values),
    push: {
      ...push_ahead(root, state, publish),
      follow_ups: publish.followUps.map((line) => fill(line, values)),
    },
  };
}

export function finish(root) {
  const state = read_state(root);
  if (state === null) refuse('no_plan', 'no release is planned here, so there is nothing to finish.');
  const config = load_config(root);
  const values = values_for(state.new, state.date, config.marker);

  if (committed_sha(root, state) === null) {
    const stopped = commit_release(root, state, config, heading_anchor(config.changelog, values));
    if (stopped !== null) return stopped;
  }
  // Written down before anything else can go wrong: from here on there's nothing to put back.
  const sha = state.sha ?? git(root, ['rev-parse', 'HEAD']).trim();
  const committed = { ...state, sha, push: parts_to_push(state, config.publish) };
  write_state(root, committed);
  make_tag(root, committed, '`finish`');
  return { mode: 'finished', ...release_facts(root, committed, config, values) };
}

// The commit that a tag for the current version belongs on: the newest one that marks it. A
// repository that starts out with its first version written in has none, and there the last
// commit will do if its changelog has notes for the version. Once something was released, the
// last commit can be any work since, and only a person can say which one was the release.
function commit_to_tag(root, { marker, changelog, publish }, version, values) {
  const marked = release_commit(root, marker, version);
  if (marked !== null) return marked;
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  if (notes_in(root, head, changelog, values) === null) {
    refuse('nothing_to_release', `no commit marks a release of ${values.version}, and ${changelog.path} has no section for it, so there is nothing to tag.`);
  }
  if (has_release(root, marker)) {
    const and_push = publish.pushTag ? ` \`push\` won't know of that one, so send it by hand too: \`git push origin ${values.tag}\`.` : '';
    refuse('nothing_to_release', `${changelog.path} has a section for ${values.version}, but no commit is called "${fill(marker.commit, values)}", so there's no telling which one released it. Find that commit and tag it by hand: \`git tag -a ${values.tag} -m ${values.tag} <commit>\`.${and_push}`);
  }
  return head;
}

// Whatever stops a release stops this.
export function tag_only(root) {
  check_tree(root);
  const config = load_config(root);
  const { marker, preflight, publish, changelog, semver } = config;
  if (!marker.tag) refuse('config', 'this repository makes no tags: `marker.tag` is false in .claude/version.json.');
  check_branch(root, preflight.branch, publish.pushBranch);
  const { versions: [current] } = check_versions(root, config);
  const version = parse_version(current);
  check_prerelease(semver.prerelease, is_prerelease(version));
  const values = values_for(current, today(changelog), marker);
  check_tag(root, values.tag);

  const sha = commit_to_tag(root, config, version, values);
  check_remote(root, config, values.tag);
  const release = { branch: current_branch(root), new: current, tag: values.tag, date: values.date, sha };
  const state = { ...release, push: parts_to_push(release, publish) };
  make_tag(root, state, '`--tag-only`');
  write_state(root, state);
  return { mode: 'tagged', ...release_facts(root, state, config, values) };
}

// The newest commit since the plan that brought in some of the release, or null when none of it
// is in HEAD. The new version tells: a commit can touch the same file for a reason of its own,
// and one that was reverted has nothing in there any more.
function commit_that_took(root, { head, new: version, paths }) {
  const alone = new RegExp(`(?<![\\d.])${escape_regex(version)}(?![\\w.+-])`, 'g');
  const count = (commit, path) => (ask_git(root, ['show', `${commit}:${path}`]) ?? '').match(alone)?.length ?? 0;
  const taken = paths.filter((path) => count('HEAD', path) > count(head, path));
  if (taken.length === 0) return null;
  return ask_git(root, ['--literal-pathspecs', 'log', '-1', '--no-show-signature', '--format=%h "%s"', `-S${version}`, `${head}..HEAD`, '--', ...taken]) || null;
}

// Files can be put back. A commit is somebody's by then, and may hold more than the release.
export function abort(root) {
  const state = read_state(root);
  if (state === null) refuse('no_plan', 'no release is planned here, so there is nothing to undo.');
  const sha = committed_sha(root, state);
  if (sha !== null) {
    refuse('no_plan', `${state.new} is committed as ${sha.slice(0, 9)}, and \`abort\` takes no commit back. \`finish\` makes a tag that is missing, and \`push\` sends the release. To call it off, undo that commit and its tag by hand.`);
  }
  const commit = commit_that_took(root, state);
  if (commit !== null) {
    refuse('no_plan', `${state.new}, or some of it, was committed in ${commit}, and \`abort\` takes no commit back. Undo that one by hand, and then \`abort\` puts back what is left.`);
  }
  return { mode: 'aborted', old: state.old, new: state.new, restored: undo_release(root, state) };
}
