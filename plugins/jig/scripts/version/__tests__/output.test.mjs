// What the engine prints has to arrive whole, however long it is. A pipe holds some 64 KB, and
// a process that ends itself while more is waiting takes the rest along.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refused, scratch_repo, write } from './helpers/repo.mjs';

test('an error that is longer than a pipe holds arrives whole', (t) => {
  const root = scratch_repo(t, {
    files: { 'package.json': { name: 'example', version: '1.2.3' } },
    config: { targets: [{ type: 'json', path: 'package.json', key: 'version' }] },
  });
  // Some 300 KB of names, all in the top folder: git names a new folder once, whatever it holds.
  const names = Array.from({ length: 3000 }, (_, i) => `${'a-long-name-'.repeat(8)}${i}`);
  write(root, Object.fromEntries(names.map((name) => [name, ''])));
  const { type, message } = refused(root, 'patch');
  assert.equal(type, 'dirty_tree');
  assert.equal(message.split('?? ').length - 1, names.length);
});
