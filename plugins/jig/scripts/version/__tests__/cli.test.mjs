// The engine's command line: which command, before anything that command does.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fingerprint, release, scratch_repo } from './helpers/repo.mjs';

for (const args of [[], ['patch'], ['bump', 'patch'], ['finish', 'now'], ['push', '--force'], ['abort', 'patch'], ['toString']]) {
  test(`release.mjs ${args.join(' ') || 'on its own'} names the command it wants and changes nothing`, (t) => {
    const root = scratch_repo(t, {
      files: { 'package.json': { name: 'example', version: '1.2.3' } },
      config: { targets: [{ type: 'json', path: 'package.json', key: 'version' }] },
    });
    const before = fingerprint(root);
    const { status, out } = release(root, ...args);
    assert.equal(status, 0);
    assert.equal(out.mode, 'usage');
    assert.match(out.message, /`plan`/);
    assert.deepEqual(fingerprint(root), before);
  });
}
