// An expected failure: the run stops here, and the CLI prints the reason as JSON and exits 0,
// since a non-zero exit would keep it from the skill. Whatever is thrown without an
// `error_type` is a crash.
export function refuse(error_type, message) {
  throw Object.assign(new Error(message), { error_type });
}
