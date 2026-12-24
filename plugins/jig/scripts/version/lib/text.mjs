export function escape_regex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
