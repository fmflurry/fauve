/* global fetch */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { URL } from 'node:url';
import { graphicalChoice } from './install-ui.mjs';

it('accepts a single authenticated choice and streams the build result', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fauve-gui-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'index.html'), 'setup');
  writeFileSync(join(root, 'fat-chaton-guide.webp'), 'portrait');
  const setup = { missing: ['Rust'], autoUpdate: false };
  const opened = Promise.withResolvers();
  const choice = graphicalChoice(root, () => setup, opened.resolve);
  const { origin, hash } = new URL(await opened.promise);
  const headers = { origin, 'x-fauve-install': hash.slice(1) };
  const submit = (route, overrides = {}) =>
    fetch(origin + route, {
      method: 'POST',
      headers: { ...headers, ...overrides },
    });
  const page = await fetch(origin);
  assert.equal(await page.text(), 'setup');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const guide = await fetch(origin + '/fat-chaton-guide.webp');
  assert.equal(guide.headers.get('content-type'), 'image/webp');
  assert.equal(await guide.text(), 'portrait');
  assert.equal((await fetch(origin + '/package.json')).status, 404);
  assert.equal((await submit('/client', { origin: 'https://other.invalid' })).status, 403);
  assert.equal((await submit('/client', { 'x-fauve-install': '' })).status, 403);
  assert.equal((await submit('/arbitrary')).status, 404);
  assert.deepEqual(await (await submit('/check')).json(), setup);
  const response = await submit('/client', { 'x-fauve-auto-update': 'on' });
  const ui = await choice;
  assert.equal(ui.mode, 'client');
  assert.equal(ui.autoUpdate, true);
  ui.update({ phase: 'desktop' });
  assert.equal((await submit('/server')).status, 409);
  ui.finish({ done: true });
  assert.deepEqual(
    (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
    [{ phase: 'desktop' }, { done: true }],
  );
});

it('falls back to the terminal when no browser can be launched', async () => {
  assert.equal(
    await graphicalChoice(
      '.',
      () => [],
      () => {
        throw new Error('no opener');
      },
    ),
    null,
  );
});
