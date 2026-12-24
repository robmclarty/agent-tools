const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

export function bump_semver(current, type) {
  const m = SEMVER_RE.exec(current);
  if (!m) throw new Error(`unparseable semver: ${current}`);
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (type === 'major') return `${major + 1}.0.0`;
  if (type === 'minor') return `${major}.${minor + 1}.0`;
  if (type === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`unknown bump type: ${type}`);
}
