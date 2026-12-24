// Lockfiles that repeat their project's own version. When a release leaves one behind, the
// next install rewrites it, and a CI that installs from the lockfile alone may fail.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// uv lists the project itself among its packages, as the one that is right here.
const UV_PROJECT = /\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"\nsource = \{ (?:editable|virtual) = "\." \}/;

// npm has the version in two places, the second under an empty name.
function npm_entries(text) {
  const lock = JSON.parse(text);
  return [['version', lock.version], [['packages', '', 'version'], lock.packages?.['']?.version]]
    .filter(([, version]) => typeof version === 'string')
    .map(([key, version]) => ({ target: { type: 'json', path: 'package-lock.json', key }, version }));
}

function uv_entries(text) {
  const [, name, version] = UV_PROJECT.exec(text) ?? [];
  if (name === undefined) return [];
  return [{ target: { type: 'regex', path: 'uv.lock', match: `name = "${name}"\nversion = "{semver}"` }, version }];
}

const LOCKFILES = [
  ['package-lock.json', 'package.json', npm_entries],
  ['uv.lock', 'pyproject.toml', uv_entries],
];

// Each place in a lockfile that holds the version: the `manifest` it follows, the `target` a
// config needs to keep it in step, and the `version` there now.
export function read_lockfiles(root) {
  return LOCKFILES.filter(([path]) => existsSync(join(root, path))).flatMap(([path, manifest, entries]) => {
    try {
      return entries(readFileSync(join(root, path), 'utf8')).map((entry) => ({ manifest, ...entry }));
    } catch {
      // Not JSON. That is for npm to say.
      return [];
    }
  });
}
