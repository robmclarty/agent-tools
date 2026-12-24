// The second half of a release, once its section is written: check it, run the repository's
// own check, and make the commit and the tag. Or call the release off.
//
// `finish` can be run again after anything but a red check. It goes by what the repository
// holds and not by how far it got, so a run that was cut off is finished by the next one.

import { spawnSync } from 'node:child_process';
import { extract_section, heading_anchor, read_changelog, section_problems } from './changelog.mjs';
import { load_config } from './config.mjs';
import { ask_git, attempt_git, git, tail } from './git.mjs';
import { refuse } from './refusal.mjs';
import { read_state, sort_changes, undo_release, write_state } from './state.mjs';
import { fill } from './text.mjs';

// Whether the release commit is there already.
function is_committed(root, { head, subject }) {
  const [now, parent, says] = git(root, ['log', '-1', '--no-show-signature', '--format=%H%n%P%n%s']).split('\n');
  if (now === head) return false;
  if (parent === head && says === subject) return true;
  return refuse('head_moved', `the release was planned on ${head.slice(0, 9)}, and HEAD is ${now.slice(0, 9)} "${says}" now. \`abort\` puts the release's files back, and then it can be planned again.`);
}

function run_check(root, command) {
  const { status, signal, stdout } = spawnSync('sh', ['-c', `exec 2>&1\n${command}`], {
    cwd: root, encoding: 'utf8', maxBuffer: Infinity, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return status === 0 ? null : { exit: status ?? signal, tail: tail(stdout) };
}

// Commit the release's files and nothing else. Returns why not, or null when it's done.
function commit_release(root, state, { changelog, verify }, anchor) {
  const { own, strays } = sort_changes(root, state);
  const list = (paths) => paths.map((path) => `  ${path}`).join('\n');
  if (strays.length > 0) {
    refuse('dirty_tree', `a release commit must contain only the release, and these changes aren't part of it:\n${list(strays)}`);
  }
  const lost = state.paths.filter((path) => !own.includes(path));
  if (lost.length > 0) {
    refuse('no_plan', `these files don't have the release's changes in them, so it can't be finished:\n${list(lost)}\n\`abort\` puts the rest back, and then it can be planned again.`);
  }
  const problems = section_problems(read_changelog(root, changelog.path), anchor);
  if (problems.length > 0) return { mode: 'invalid_changelog', problems };

  const failure = verify === null ? null : run_check(root, verify);
  if (failure !== null) {
    undo_release(root, state);
    return { mode: 'verify_failed', command: verify, ...failure };
  }

  git(root, ['--literal-pathspecs', 'add', '--', ...sort_changes(root, state).own]);
  const output = attempt_git(root, ['commit', '-q', '-m', state.subject]);
  return output === null ? null : { mode: 'commit_failed', output };
}

function make_tag(root, tag, sha) {
  const commit = ask_git(root, ['rev-parse', '--verify', '-q', `refs/tags/${tag}^{commit}`]);
  if (commit === sha) return;
  if (commit !== null) {
    refuse('tag_exists', `the release is committed as ${sha.slice(0, 9)}, and the tag ${tag} is on ${commit.slice(0, 9)} already.`);
  }
  const output = attempt_git(root, ['tag', '-a', tag, '-m', tag, sha]);
  if (output !== null) refuse('runtime', `the release is committed as ${sha.slice(0, 9)}, and git couldn't make the tag ${tag}:\n${output}`);
}

export function finish(root) {
  const state = read_state(root);
  if (state === null) refuse('no_plan', 'no release is planned here, so there is nothing to finish.');
  const config = load_config(root);
  const { publish, changelog, marker } = config;
  const values = { version: state.new, tag: fill(marker.tagName, { version: state.new }), date: state.date };
  const anchor = heading_anchor(changelog, values);

  if (state.sha === undefined && !is_committed(root, state)) {
    const stopped = commit_release(root, state, config, anchor);
    if (stopped !== null) return stopped;
  }
  const sha = state.sha ?? git(root, ['rev-parse', 'HEAD']).trim();
  if (state.tag !== null) make_tag(root, state.tag, sha);
  write_state(root, { ...state, sha });
  return {
    mode: 'finished',
    sha,
    tag: state.tag,
    section: extract_section(git(root, ['show', `${sha}:${changelog.path}`]), anchor),
    push: {
      branch: publish.pushBranch,
      tag: publish.pushTag && state.tag !== null,
      confirm: publish.confirm,
      follow_ups: publish.followUps.map((line) => fill(line, values)),
    },
  };
}

export function abort(root) {
  const state = read_state(root);
  if (state === null) refuse('no_plan', 'no release is planned here, so there is nothing to undo.');
  if (state.sha !== undefined) {
    refuse('no_plan', `${state.new} is committed as ${state.sha.slice(0, 9)}, so it's no longer a plan that can be undone.`);
  }
  return { mode: 'aborted', old: state.old, new: state.new, restored: undo_release(root, state) };
}
