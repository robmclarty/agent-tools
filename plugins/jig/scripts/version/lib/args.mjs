// What the user typed after the skill's name: `{ request }` for a release, which is what
// `next_version` takes, `{ mode }` for what isn't one, or `{ error }`.

const BUMPS = ['patch', 'minor', 'major'];
const ALONE = { init: 'init', '--repair-skew': 'repair-skew' };
const FORMS = 'patch|minor|major [--pre <name>], pre [<name>], release, --repair-skew, or init';

export function parse_args(args) {
  if (args.length === 0) return { error: `no arguments — expected ${FORMS}.` };

  const alone = args.find((a) => Object.hasOwn(ALONE, a));
  if (alone) return args.length === 1 ? { mode: ALONE[alone] } : { error: `\`${alone}\` takes no other arguments.` };

  const request = read_request(args);
  return request.error ? request : { request };
}

function read_request([form, ...rest]) {
  if (BUMPS.includes(form)) {
    if (rest.length === 0) return { bump: form };
    if (rest.length === 2 && rest[0] === '--pre') return { bump: form, pre: rest[1] };
    return { error: `unexpected after \`${form}\`: ${rest.join(' ')} (expected nothing, or \`--pre <name>\`).` };
  }
  if (form === 'pre' && rest.length < 2) return { pre: rest[0] ?? null };
  if (form === 'release' && rest.length === 0) return { release: true };
  return { error: `unknown argument: ${[form, ...rest].join(' ')} (expected ${FORMS}).` };
}
