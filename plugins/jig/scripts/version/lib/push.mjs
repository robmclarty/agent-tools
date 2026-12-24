// The last part of a release: send its commit, then its tag.
//
// The branch goes first, so that a tag which starts something in CI is never ahead of it.
// What is sent is what `finish` made and nothing that came later. A push that failed can be
// run again: what got through isn't sent twice, even if somebody has pushed to the branch
// since.

import { ask_git, attempt_git, has_remote } from './git.mjs';
import { refuse } from './refusal.mjs';
import { clear_state, read_state } from './state.mjs';

// The longest that the skill waits for a call. A pre-push hook may run every test there is.
const PUSH_TIMEOUT = 10 * 60 * 1000;

// The parts of a release that the config wants sent.
export function parts_to_push({ tag }, { pushBranch, pushTag }) {
  return { branch: pushBranch, tag: pushTag && tag !== null };
}

// What `push` will have to do, and whether to ask somebody first. There is nothing to ask when
// there is nothing to send, or nowhere to send it.
export function push_ahead(root, release, publish) {
  const parts = parts_to_push(release, publish);
  return { ...parts, confirm: publish.confirm && (parts.branch || parts.tag) && has_remote(root) };
}

// A commit that was amended or a tag that was moved is somebody's change of mind. What to do
// about it depends on what they meant, so each message has a way on for either. It's the
// release's own branch that counts, and not the one that happens to be checked out. A release
// made on a detached HEAD has only its tag.
function check_release(root, { sha, tag, branch, new: version }, sends_tag) {
  if (branch !== null && ask_git(root, ['merge-base', '--is-ancestor', sha, `refs/heads/${branch}`]) === null) {
    const rewritten = tag === null
      ? 'push the branch by hand'
      : `delete the tag ${tag} and tag the commit that releases ${version} now with \`--tag-only\`, and then \`push\` goes on`;
    refuse('head_moved', `the release commit, ${sha.slice(0, 9)}, isn't on \`${branch}\` any more. Nothing was pushed. If it was amended or rebased, ${rewritten}. If it was taken back, there is nothing left to push.`);
  }
  if (sends_tag && ask_git(root, ['rev-parse', '--verify', '-q', `refs/tags/${tag}^{commit}`]) !== sha) {
    refuse('head_moved', `the tag ${tag} isn't on the release commit, ${sha.slice(0, 9)}, any more. Nothing was pushed. \`finish\` puts it back there once it's deleted, and then \`push\` goes on. If it was moved on purpose, push it by hand, and the branch with it.`);
  }
}

// Whether origin's branch holds a commit already, as far as git knows here. It takes note of
// what a push got through, and of what a fetch finds.
function is_on_origin(root, branch, sha) {
  return ask_git(root, ['merge-base', '--is-ancestor', sha, `refs/remotes/origin/${branch}`]) !== null;
}

export function push(root) {
  const state = read_state(root);
  if (state === null) refuse('no_plan', 'no release is waiting here to be pushed.');
  if (state.sha === undefined) refuse('no_plan', `${state.new} is planned and not committed yet. \`finish\` comes first.`);

  // What `finish` said would go. Another branch can be checked out by now, with another config.
  const { branch, tag } = state.push;
  const reason = !branch && !tag ? 'not_configured' : !has_remote(root) ? 'no_remote' : null;
  if (reason !== null) {
    clear_state(root);
    return { mode: 'push_skipped', reason };
  }
  check_release(root, state, tag);
  const refs = [
    ...(branch && !is_on_origin(root, state.branch, state.sha)
      ? [{ step: 'branch', ref: `${state.sha}:refs/heads/${state.branch}` }]
      : []),
    ...(tag ? [{ step: 'tag', ref: `refs/tags/${state.tag}` }] : []),
  ];
  for (const { step, ref } of refs) {
    // Whoever has git send tags along by itself would send one that the config keeps here.
    const output = attempt_git(root, ['push', '--no-follow-tags', 'origin', ref], {
      timeout: PUSH_TIMEOUT, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    if (output !== null) return { mode: 'push_failed', step, output };
  }
  clear_state(root);
  return { mode: 'pushed', branch: branch ? state.branch : null, tag: tag ? state.tag : null };
}
