// Tests for the facts of a release that the plan states, so that nobody downstream works them
// out again: the tag, the kind, the date and the changelog's heading and sections.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heading_anchor, render_heading, today } from '../lib/changelog.mjs';
import { engine, scratch_repo } from './helpers/repo.mjs';

const PACKAGE = { type: 'json', path: 'package.json', key: 'version' };

function planned(t, args, { version = '1.2.3', commits, ...config } = {}) {
  const { status, out } = engine(scratch_repo(t, {
    files: { 'package.json': { name: 'example', version } },
    config: { targets: [PACKAGE], ...config },
    commits,
  }), ...args);
  assert.equal(out.mode, 'planned', out.message);
  assert.equal(status, 0);
  return out;
}

// ---------------------------------------------------------------- tag and kind

test('the tag is the one the config names, and null where there are none', (t) => {
  assert.equal(planned(t, ['patch']).tag, 'v1.2.4');
  assert.equal(planned(t, ['patch'], { marker: { tagName: 'example@{version}' } }).tag, 'example@1.2.4');
  assert.equal(planned(t, ['patch'], { marker: { tag: false } }).tag, null);
});

test('a candidate says that it is one', (t) => {
  const semver = { prerelease: { enabled: true } };
  assert.equal(planned(t, ['minor'], { semver }).kind, 'release');
  const { kind, tag, changelog, date } = planned(t, ['minor', '--pre', 'rc'], { semver });
  assert.deepEqual({ kind, tag }, { kind: 'prerelease', tag: 'v1.3.0-rc.1' });
  assert.equal(changelog.heading, `## v1.3.0-rc.1 — ${date}`);
});

// ---------------------------------------------------------------- date

test('the date is the day here, or the day in UTC where the config says so', (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  process.env.TZ = 'Asia/Tokyo';
  const late = new Date('2026-02-28T23:30:00Z');
  assert.equal(today({ date: 'local' }, late), '2026-03-01');
  assert.equal(today({ date: 'utc' }, late), '2026-02-28');
});

// ---------------------------------------------------------------- heading

const VALUES = { version: '1.3.0', tag: 'v1.3.0', date: '2026-01-02' };
const HEADINGS = {
  '## v{version} — {date}': '## v1.3.0 — 2026-01-02',
  '## {version} — {date}': '## 1.3.0 — 2026-01-02',
  '## [{version}] - {date}': '## [1.3.0] - 2026-01-02',
  '## {version}': '## 1.3.0',
  '## {tag} ({date})': '## v1.3.0 (2026-01-02)',
};

for (const [heading, expected] of Object.entries(HEADINGS)) {
  test(`the heading "${heading}" becomes "${expected}", which its own anchor finds`, () => {
    const changelog = { heading, initialHeading: null, extract: null };
    assert.equal(render_heading(changelog, VALUES, false), expected);
    assert.match(expected, heading_anchor(changelog, VALUES));
  });
}

test('the first release can have a heading of its own', (t) => {
  const changelog = { initialHeading: '## v{version} — initial release' };
  const first = planned(t, ['minor'], { version: '0.0.0', commits: ['feat: add search'], changelog });
  assert.equal(first.changelog.heading, '## v0.1.0 — initial release');
  const later = planned(t, ['minor'], { changelog });
  assert.equal(later.changelog.heading, `## v1.3.0 — ${later.date}`);
});

// ---------------------------------------------------------------- sections

test('the sections are the ones the config settles on, style or not', (t) => {
  assert.deepEqual(planned(t, ['patch']).format, {
    sections: ['Added', 'Changed', 'Fixed', 'Internal'], sectionStyle: 'headings', lead: 'none',
  });
  const changelog = { style: 'keep-a-changelog', sections: ['Added', 'Fixed'], sectionStyle: 'labels', lead: 'optional' };
  assert.deepEqual(planned(t, ['patch'], { changelog }).format, {
    sections: ['Added', 'Fixed'], sectionStyle: 'labels', lead: 'optional',
  });
});
