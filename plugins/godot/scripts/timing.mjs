// A timed decision is a range of trials, not just a single successful replay.
// Parse stdout alone: Godot can duplicate each record in the engine log.
export function validTiming(t) {
  return t && typeof t === 'object' && Object.keys(t).every(k => ['hz', 'from', 'to', 'minTicks'].includes(k)) &&
    [t.hz, t.from, t.to, t.minTicks].every(Number.isSafeInteger) && t.hz >= 1 && t.hz <= 1000 &&
    t.from >= 0 && t.to <= 5_000_000 &&
    t.to - t.from < 512 && t.minTicks >= 1 && t.minTicks <= t.to - t.from - 1;
}

export function timingDrift(a, b) {
  return a?.hz !== b?.hz || a?.outcomes !== b?.outcomes;
}

export function timingWindow(stdout, { hz, from, to, minTicks }) {
  const lines = stdout.split(/\r?\n/).filter(line => line.startsWith('GODOT TIMING'));
  const incomplete = { reason: 'timing-samples' };
  if (lines.length !== to - from + 1) return incomplete;
  let streak = 0, longest = 0, end;
  let outcomes = '';
  for (const [i, line] of lines.entries()) {
    const row = /^GODOT TIMING ([1-9]\d{0,3}) (0|[1-9]\d{0,6}) (hit|miss)$/.exec(line);
    if (!row || Number(row[2]) !== from + i || hz !== Number(row[1])) return incomplete;
    const hit = row[3] === 'hit';
    outcomes += hit ? '1' : '0';
    streak = hit ? streak + 1 : 0;
    if (streak > longest) {
      longest = streak;
      end = from + i;
    }
  }
  // Require a miss on each side so a clipped search can't certify a window.
  const timing = { hz, from, to, outcomes, minTicks, longest,
    window: longest ? [end - longest + 1, end] : null, durationMs: Math.round(longest * 1000 / hz) };
  if (outcomes.startsWith('1') || outcomes.endsWith('1')) return { timing, reason: 'timing-boundary' };
  return { timing, reason: longest < minTicks ? 'timing-window' : undefined };
}
