// How a changelog should sound in this repository, in the words of a person who wrote some of
// its prose.
//
// Exemplars are written by hand. They're handed over word for word, and nothing here ever
// writes to one. An earlier release's entry is none: a model wrote it, and a model that takes
// after it makes a copy of a copy.

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { refuse } from './refusal.mjs';
import { expand_glob } from './targets.mjs';

// This much of them goes into the plan. The rest is named, for the model to read.
const BUDGET = 16 * 1024;

export const NO_VOICE = { source: null, files: [], unread: [] };

// Whether a path that exists stays in the repository, wherever its links lead.
function is_inside(root, path) {
  const way = relative(realpathSync(root), realpathSync(join(root, path)));
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

// The exemplars that checkride's `prose` check holds the repository's other prose to.
function checkride_exemplars(root) {
  try {
    const path = JSON.parse(readFileSync(join(root, 'checkride.config.json'), 'utf8')).checks.prose.exemplars;
    return typeof path === 'string' && existsSync(join(root, path)) && is_inside(root, path) ? path : null;
  } catch {
    return null;
  }
}

function texts_at(root, path) {
  if (!statSync(join(root, path)).isDirectory()) return [path];
  return expand_glob(root, `${path}/*.md`).map((file) => relative(root, file));
}

// The exemplars at `changelog.voice`, a file or a folder, or else checkride's. `source` says
// where they are, and `unread` lists the ones that didn't fit.
export function read_voice(root, voice) {
  if (voice !== null && !existsSync(join(root, voice))) {
    refuse('config', `\`changelog.voice\` is ${voice}, and there is nothing at that path.`);
  }
  const source = voice ?? checkride_exemplars(root);
  if (source === null) return NO_VOICE;
  let room = BUDGET;
  const files = [];
  const unread = [];
  for (const path of texts_at(root, source)) {
    // What is read here ends up in the plan, and may end up in a changelog.
    if (!is_inside(root, path)) refuse('config', `the exemplar ${path} is a link that leads out of the repository.`);
    const text = readFileSync(join(root, path), 'utf8');
    if (Buffer.byteLength(text) > room) {
      unread.push(path);
    } else {
      room -= Buffer.byteLength(text);
      files.push({ path, text });
    }
  }
  return { source, files, unread };
}
