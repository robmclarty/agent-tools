// A click in the real exported HTML shell. Chromium requests AudioWorklet
// scripts outside Playwright's page routes, so serve the same bytes on loopback.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest, requireThat } from './project.mjs';
import { judge } from './verdict.mjs';

const types = { html: 'text/html; charset=utf-8', js: 'text/javascript', wasm: 'application/wasm',
  png: 'image/png', pck: 'application/octet-stream' };
const assets = ['index.html', 'index.js', 'index.wasm', 'index.pck', 'index.png', 'index.icon.png',
  'index.apple-touch-icon.png', 'index.audio.position.worklet.js', 'index.audio.worklet.js', 'index.worker.js'];
export async function host(files, responses) {
  const prefix = '/' + randomBytes(24).toString('hex');
  let origin;
  const server = createServer((request, response) => {
    const file = request.method === 'GET' && 'http://' + request.headers.host === origin
      && (!request.headers.origin || request.headers.origin === origin)
      && request.url.startsWith(prefix + '/') && files.get(request.url.slice(prefix.length));
    if (!file) return response.writeHead(404).end();
    responses.add(request.url.slice(prefix.length));
    response.writeHead(200, {
      'Content-Type': file.contentType, 'Content-Length': file.body.length,
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; " +
        "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; " +
        "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob:; frame-src 'none'",
    }).end(file.body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = 'http://127.0.0.1:' + server.address().port;
  return { base: origin + prefix, close() { server.close(); server.closeAllConnections(); } };
}

export function steps(viewport = '800x450', clicks = []) {
  requireThat(/^[1-9]\d{1,3}x[1-9]\d{1,3}$/.test(viewport), 'Use --viewport WIDTHxHEIGHT');
  const [width, height] = viewport.split('x').map(Number);
  requireThat(width >= 320 && height >= 180 && width <= 2560 && height <= 1600, 'Check viewport bounds');
  requireThat(clicks.length >= 1 && clicks.length <= 6, 'Supply one to six --click X,Y inputs');
  const points = clicks.map(input => {
    requireThat(/^\d{1,4},\d{1,4}(?:,same)?$/.test(input), 'Use --click X,Y or --click X,Y,same for a miss');
    const [x, y] = input.split(',').map(Number);
    requireThat(x < width && y < height, 'Click outside the viewport');
    return { x, y, ...(input.endsWith(',same') && { same: true }) };
  });
  return { width, height, points };
}

export function exported(folder) {
  const home = realpathSync(folder);
  const files = new Map();
  let total = 0;
  for (const name of assets) {
    const path = join(home, name);
    if (!existsSync(path) && assets.indexOf(name) >= 4) continue;
    const stat = lstatSync(path);
    total += stat.size;
    requireThat(stat.isFile() && stat.size > 0 && total <= 128 * 1024 * 1024,
      'Use a standard Web export up to 128 MiB, with regular files only');
    const body = readFileSync(path);
    requireThat(body.length === stat.size, 'Export changed while reading');
    files.set('/' + name, { body, contentType: types[name.split('.').at(-1)], hash: digest(body) });
  }
  return files;
}

export async function web(folder, args) {
  const { width, height, points } = steps(args.viewport, args.click);
  requireThat(args.playwright && args.frames, 'Supply --playwright MODULE and a fresh --frames DIR');
  const out = resolve(args.frames);
  requireThat(realpathSync(dirname(out)) === dirname(out) && !existsSync(out), 'Choose a fresh frame folder without links');
  const files = exported(folder);
  const expected = args['expect-pack'];
  if (expected !== undefined) {
    requireThat(/^[a-f0-9]{64}$/.test(expected) && files.get('/index.pck').hash === expected,
      'Web index.pck differs from the expected digest. Rehearse that exact file first.');
  }
  const { chromium } = await import(pathToFileURL(realpathSync(args.playwright)).href);
  const tool = digest(['web', 'godot', 'project', 'verdict'].map(name =>
    readFileSync(new URL(name + '.mjs', import.meta.url), 'utf8')).join('\0'));
  const responses = new Set(), problems = new Set(), pictures = [], actions = [];
  const engine = [];
  let size = 0;
  const server = await host(files, responses);
  let browser;
  try {
    browser = await chromium.launch({ headless: true, timeout: 20000 });
    mkdirSync(out, { mode: 0o700 });
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
      serviceWorkers: 'block', acceptDownloads: false, permissions: [] });
    await context.route('**/*', async route => {
      const request = route.request();
      if (!request.url().startsWith(server.base + '/') || request.method() !== 'GET'
        || !files.has(request.url().slice(server.base.length))) {
        problems.add('unsupported-request');
        return route.abort();
      }
      await route.continue();
    });
    await context.routeWebSocket('**/*', ws => { problems.add('unsupported-socket'); ws.close(); });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const trace = error => { if (args.trace) console.error(String(error?.stack || error).replaceAll(server.base, '[local]').slice(0, 1600)); };
    page.on('pageerror', error => { trace(error); problems.add('browser-error'); });
    page.on('crash', () => problems.add('browser-crash'));
    page.on('console', message => {
      if (message.type() === 'error') { trace(message.text()); problems.add('console-error'); }
      const line = message.text();
      size += line.length;
      if (size <= 1024 * 1024) engine.push(line);
      else problems.add('output-limit');
    });
    const canvas = page.locator('#canvas');
    async function frame(name) {
      const bytes = await canvas.screenshot({ timeout: 8000 });
      const hash = digest(bytes);
      writeFileSync(join(out, name + '.png'), bytes, { mode: 0o600, flag: 'wx' });
      pictures.push({ name, hash });
      return hash;
    }
    try {
      await page.goto(server.base + '/index.html', { waitUntil: 'domcontentloaded' });
      await canvas.waitFor({ state: 'visible' });
      await page.locator('#status').waitFor({ state: 'hidden', timeout: 45000 });
      requireThat(responses.has('/index.wasm') && responses.has('/index.pck'), 'Missing Web inputs');
      await page.waitForTimeout(600);
      for (const [i, { x, y, same }] of points.entries()) {
        const onCanvas = await page.evaluate(({ x, y }) =>
          document.elementFromPoint(x, y) === document.querySelector('#canvas'), { x, y });
        if (!onCanvas) { problems.add('click-blocked'); break; }
        await page.mouse.move(x, y);
        await page.waitForTimeout(250);
        const control = await frame(i + '-control');
        await page.waitForTimeout(250);
        const before = await frame(i + '-before');
        await page.mouse.click(x, y, { delay: 80 });
        await page.waitForTimeout(350);
        const after = await frame(i + '-after');
        actions.push({ x, y, stableBefore: control === before, changed: before !== after,
          expected: same ? 'unchanged' : 'changed' });
      }
      await page.waitForTimeout(250);
    } catch (error) { trace(error); problems.add('browser-incomplete'); }
    const result = judge({ exit: 0, output: engine.join('\n'), startup: true });
    for (const reason of result.reasons) problems.add(reason);
    const incomplete = actions.length !== points.length || actions.some(a =>
      !a.stableBefore || a.changed !== (a.expected === 'changed'));
    const report = {
      schema: 'godot.web/1', scope: 'chromium-click-frames', browser: browser.version(), tool,
      verdict: problems.size ? 'failed' : incomplete ? 'inconclusive' : 'captured',
      viewport: { width, height }, actions, problems: [...problems], pictures,
      expectedPack: expected, packMatched: expected === undefined ? null :
        responses.has('/index.pck') && files.get('/index.pck').hash === expected,
      served: Object.fromEntries([...responses].sort().map(path => [path, files.get(path).hash])),
      humanCheck: 'Inspect each frame and confirm the intended result. A visual change alone cannot prove gameplay or sound.',
    };
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    return report;
  } finally { server.close(); await browser?.close(); }
}
