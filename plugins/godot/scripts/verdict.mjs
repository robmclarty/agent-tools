// The marker, exit status and complete engine output are independent evidence.
const failures = [
  ['engine-error', /\b(?:SCRIPT ERROR|ERROR|FATAL):|Parse Error|Failed to load resource|Segmentation fault/i],
  ['shutdown', /instances? (?:was|were) leaked|resources still in use|leaked at exit/i],
  ['assertion', /^\s*(?:FAIL(?:ED)?\b|assertion failed)|\b[1-9]\d* failures?\b|\b(?:errors|failures)=[1-9]\d*/i],
];

// Keep at most two distinct frames for the first fault, so a custom assertion
// helper can point back to its caller. Never copy a path or message from a log.
function firstSites(lines, start, scripts) {
  const sites = [];
  if (!scripts || start < 0) return sites;
  for (let i = start; i < Math.min(start + 14, lines.length) && sites.length < 2; i++) {
    const line = lines[i];
    if (i > start && failures.some(([, pattern]) => pattern.test(line))) break;
    if (line.length > 2048 || !/^(?:at:|\[\d+\]|SCRIPT ERROR:|ERROR:)/.test(line)) continue;
    const match = /\(([^()\r\n]{1,1024}\.gd):([1-9]\d{0,6})\)$/.exec(line);
    const file = match && scripts.get(match[1]);
    if (!file) continue;
    const number = Number(match[2]);
    if (!sites.some(s => s.file === file && s.line === number)) sites.push({ file, line: number });
  }
  return sites;
}

export function judge({ exit, output, marker, scripts, timedOut = false, truncated = false, signal = null,
                        missing = [], startup = false }) {
  if (!startup && (typeof marker !== 'string' || !marker.trim() || /[\r\n]/.test(marker))) {
    throw Error('A single expected completion line is required');
  }
  const lines = output.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').split(/\r?\n/).map(line => line.trim());
  const complete = !startup && lines.includes(marker);
  const faults = new Set(), gaps = new Set();
  const cert = lines.some(line => /get_system_ca_certificates/.test(line));
  let first = -1, engineFault = -1;
  for (const [i, line] of lines.entries()) {
    for (const [code, pattern] of failures) if (pattern.test(line)) {
      if (first < 0) first = i;
      // The stdout summary can precede the actual error on stderr.
      if (engineFault < 0 && code === 'engine-error') engineFault = i;
      faults.add(code);
    }
    if (/\b(?:0 (?:checks|tests|cases)(?:[,.]|$| (?:over|ran|executed|run)\b)|no tests (?:found|executed)|executed test cases.*\(\s*0\/)/i.test(line)) {
      gaps.add('empty-suite');
    }
    if (/\brequired (?:check|test|suite) skipped\b/i.test(line)) gaps.add('skipped-required');
  }
  if (cert) faults.add('host-certificates');
  if (timedOut) gaps.add('timeout');
  else if (truncated) gaps.add('output-limit');
  else if (exit !== 0 || signal) faults.add('process');
  if (!startup && !complete) gaps.add('no-completion');
  if (missing.length) gaps.add('missing-artifact');
  const sites = firstSites(lines, engineFault < 0 ? first : engineFault, scripts);
  return {
    verdict: faults.size ? 'failed' : gaps.size ? 'incomplete' : 'passed',
    exit, complete, reasons: [...faults, ...gaps], ...(sites.length && { sites }),
  };
}

// Re-evaluate labelled observations without executing any supplied content.
export function replay(data) {
  if (!Array.isArray(data.cases) || data.cases.length === 0) throw Error('Empty comparison');
  const rows = data.cases.map(c => {
    const marker = data.drivers[c.driver]?.completion;
    if (!Number.isInteger(c.exit_code) || !Array.isArray(c.output) || !c.output.every(x => typeof x === 'string')
        || !['passed', 'failed', 'incomplete'].includes(c.expected)) throw Error('Invalid comparison case');
    const observed = judge({ exit: c.exit_code, output: c.output.join('\n'), marker });
    return { case: c.id, expected: c.expected, exitOnly: c.exit_code === 0,
      withMarker: c.exit_code === 0 && observed.complete, ...observed };
  });
  return {
    rows, exitFalsePasses: rows.filter(row => row.exitOnly && row.expected !== 'passed').length,
    markerFalsePasses: rows.filter(row => row.withMarker && row.expected !== 'passed').length,
    disagreements: rows.filter(row => row.verdict !== row.expected).length,
  };
}
