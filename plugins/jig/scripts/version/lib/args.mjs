// What the user typed after the skill's name: `{ request, allow_breaking, dry_run }` for a
// release, where `request` is what `next_version` takes, `{ mode }` for what isn't one, or
// `{ error }`.

const BUMPS = ['patch', 'minor', 'major'];
const ALONE = { init: 'init', doctor: 'doctor', '--repair-skew': 'repair-skew', '--tag-only': 'tag-only' };
const FLAGS = ['--allow-breaking', '--dry-run'];
const FORMS = '(patch|minor|major [--pre <name>] | pre [<name>] | release | <version>) [--allow-breaking] [--dry-run] | --tag-only | --repair-skew | init | doctor';

export function parse_args(args) {
  const alone = args.find((a) => Object.hasOwn(ALONE, a));
  if (alone) return args.length === 1 ? { mode: ALONE[alone] } : { error: `\`${alone}\` takes no other arguments.` };

  const request = read_request(args.filter((a) => !FLAGS.includes(a)));
  if (request.error) return request;
  return { request, allow_breaking: args.includes('--allow-breaking'), dry_run: args.includes('--dry-run') };
}

function read_request([form, ...rest]) {
  if (form === undefined) return { error: `no release named (expected ${FORMS}).` };
  if (BUMPS.includes(form)) {
    if (rest.length === 0) return { bump: form };
    if (rest.length === 2 && rest[0] === '--pre') return { bump: form, pre: rest[1] };
    return { error: `unexpected after \`${form}\`: ${rest.join(' ')} (expected nothing, or \`--pre <name>\`).` };
  }
  if (form === 'pre' && rest.length < 2) return { pre: rest[0] ?? null };
  if (form === 'release' && rest.length === 0) return { release: true };
  // People type a tag's `v` in front, and mean the version.
  if (/^v?\d/.test(form) && rest.length === 0) return { exact: form.replace(/^v/, '') };
  return { error: `unknown argument: ${[form, ...rest].join(' ')} (expected ${FORMS}).` };
}
