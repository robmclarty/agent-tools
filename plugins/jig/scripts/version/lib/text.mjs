export function escape_regex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A config's template with its places filled in: `{version}`, `{tag}`, `{date}`.
export function fill(template, values) {
  return template.replace(/\{(version|tag|date)\}/g, (place, name) => values[name] ?? place);
}
