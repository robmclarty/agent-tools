// The operator selects each runtime path. Do not infer arbitrary directories,
// open another project's store or start a game while preparing a profile.
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { id, readProject, requireThat, runtimeFiles } from './project.mjs';

export function setup(repo, { project, include, controls = false, write = false }) {
  requireThat(id(repo), 'Use a lowercase project slug');
  const { root, project: settings } = readProject(project);
  const folder = join(root, '.spirit');
  requireThat(!lstatSync(folder, { throwIfNoEntry: false }), 'A .spirit entry already exists. Inspect the current profile.');
  requireThat(/^run\/main_scene="[^"]+"/m.test(settings), 'Choose a main scene in Godot first');
  requireThat(include?.length && include.every(name => name !== '.spirit' && !name.startsWith('.spirit/')),
    'Name the runtime files or folders with --include, excluding .spirit');
  const runtime = ['project.godot', ...include];
  requireThat(new Set(runtime).size === runtime.length, 'Name each input once. project.godot is automatic.');
  const files = runtimeFiles(root, runtime);
  requireThat([...files.keys()].some(path => /\.(?:tscn|scn)$/.test(path)), 'Include the main scene file or its folder');
  const profile = { schema: 'godot.spirit/1', repo, runtime, scenarios: {
    boot: { driver: '.spirit/boot.gd', completion: 'BOOT COMPLETE errors=0', timeout: 120, limit: 300,
      question: 'What did you try first, and what told you it worked?' },
  } };
  const output = {
    '.gdignore': '', '.gitignore': '.local/\n',
    'boot.gd': readFileSync(new URL('../fixtures/boot.gd', import.meta.url), 'utf8'),
    ...(controls && { 'controls.gd': readFileSync(new URL('../examples/skiplight/.spirit/controls.gd', import.meta.url), 'utf8') }),
    'godot.json': JSON.stringify(profile, null, 2) + '\n',
  };
  if (write) {
    // An exclusive directory creation wins races. Write the profile last.
    mkdirSync(folder, { mode: 0o700 });
    for (const [name, text] of Object.entries(output)) writeFileSync(join(folder, name), text, { mode: 0o600, flag: 'wx' });
  }
  return { schema: 'godot.setup/1', written: write, files: Object.keys(output), profile,
    runtimeFiles: files.size, scope: 'main-scene boot only',
    next: write ? 'Review the inputs, then playtest boot. Add a separate decision driver before assessing gameplay.' :
      'Review dependencies, existing external profiles and export exclusions first. Repeat with --write to create .spirit.' };
}
