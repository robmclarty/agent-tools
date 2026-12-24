// The release arguments, as typed after the skill's name. `{ error }` when they make no sense.
export function parse_args(args) {
  if (args.length === 0) {
    return { error: 'no arguments — pass `patch`, `minor`, `major`, `--repair-skew`, or `init`.' };
  }
  let bump_type = null;
  let repair_skew = false;
  let init = false;
  for (const a of args) {
    if (a === '--repair-skew') repair_skew = true;
    else if (a === 'init') init = true;
    else if (['patch', 'minor', 'major'].includes(a)) bump_type = a;
    else return { error: `unknown argument: ${a} (expected patch|minor|major, --repair-skew, or init)` };
  }
  if (init && (bump_type || repair_skew)) {
    return { error: '`init` takes no other arguments.' };
  }
  if (!init && !repair_skew && !bump_type) {
    return { error: 'pass `patch`, `minor`, or `major` to bump.' };
  }
  return { bump_type, repair_skew, init };
}
