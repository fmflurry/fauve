import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createBrowserDriver, type LiveFrame } from './browser-driver.js';
import { PNG } from 'pngjs';
import { readAttachmentBytes } from './attachments.js';
import { runChatTurn } from './chat-turn.js';
import { createDecisionGate } from './decision-gate.js';
import type { ModelProvider } from './echo-provider.js';
import { openBotStore } from './store.js';
import { chromium } from 'patchright';
import { browserChannels, pickBrowser, type ClientHints } from './browser-identity.js';
import { browserProcessId, chromeAppScript } from './mac-chrome.js';
import { createBrowserMcp } from './browser-mcp.js';
import {
  browserArgs,
  ignoredDefaultSwitches,
  launchChromiumPage,
  launchWindowedOrHeadless,
  minimizeWindow,
  wantsWindow,
  type SettleLimits,
} from './playwright-page.js';

const hostHasScreen = process.platform !== 'linux' || (process.env['DISPLAY'] ?? '').length > 0;

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

describe('playwright browser profile', () => {
  it('reports only visible sign-in fields without reading their values', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sign-in-fields-'));
    const site = await listen(`<body>
      <input autocomplete="username" value="private-user">
      <input type="password" value="private-password">
      <input autocomplete="one-time-code" hidden>
      <input autocomplete="email" hidden>
    </body>`);
    const driver = createBrowserDriver(
      dir,
      (profile) => launchChromiumPage(profile, { allowPrivate: true }),
      async () => false,
    );
    try {
      await driver.navigate(botId, site.url);
      const read = await driver.read(botId, { settled: true });
      expect(read.loginFields).toEqual({
        identifier: true,
        password: true,
        oneTime: false,
        google: false,
      });
      expect(JSON.stringify(read)).not.toContain('private-');
    } finally {
      await driver.close();
      await site.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('frames a map below the fold and attaches a circle on the exact captured pixels', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-map-'));
    const site = await listen(`<body style="margin:0;padding-top:1500px">
      <div id="map" style="width:400px;height:200px;background:#215743"></div>
      <button onclick="document.getElementById('map').remove()">Remove map</button></body>`);
    const driver = createBrowserDriver(
      path.join(dir, 'profiles'),
      (profile) => launchChromiumPage(profile, { allowPrivate: true }),
      async () => false,
    );
    const browserMcp = createBrowserMcp(driver, 'http://127.0.0.1:9');
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot({
      id: botId,
      name: 'Atlas',
      createdAt: new Date().toISOString(),
      capabilities: ['browser'],
    });
    const attachmentsRoot = path.join(dir, 'attachments');
    const gate = createDecisionGate({ now: Date.now, schedule: () => () => undefined });
    const responses: string[] = [];
    let preview = '';
    try {
      const provider: ModelProvider = {
        id: 'acp',
        async *complete(turn) {
          expect(turn.context).toContain('Attach the actual game map');
          const route = turn.browserMcp?.url.split('/').at(-1) ?? '';
          const call = async (name: string, args: Record<string, unknown>) => {
            const response = await callTool(browserMcp, route, name, args);
            responses.push(response.text);
            return response;
          };
          await call('browser_open', { url: site.url, forScreenshot: true });
          const shot = await call('browser_screenshot', { selector: '#map' });
          const captureId = shot.text.match(/captureId "([^"]+)"/)?.[1];
          await call('browser_click', { selector: 'button' });
          const marked = await call('browser_screenshot', { captureId, circle: { x: 71, y: 49 } });
          preview = marked.image ?? '';
          yield 'Voici la carte.\n' + marked.text.split('\n').at(-1);
        },
      };
      for await (const _event of runChatTurn(
        {
          store,
          provider,
          browserMcp,
          gate,
          autonomous: () => true,
          ids: () => crypto.randomUUID(),
          clock: () => new Date(),
          workspaceRoot: path.join(dir, 'workspace'),
          attachmentsRoot,
        },
        { botId, content: 'Où se trouve le PNJ ?', requestId: crypto.randomUUID() },
      )) {
        // Drain the turn so the attachment is persisted.
      }
      expect(responses[0]).toContain('400×200 #map');
      expect(responses[3]).toContain('ATTACH:');
      const message = store.listMessages(botId)?.at(-1);
      expect(message?.content).toBe('Voici la carte.');
      const attachment = message?.attachments?.[0];
      if (attachment?.kind !== 'image') throw new Error('Missing map attachment');
      const bytes = readAttachmentBytes(attachmentsRoot, attachment.id, attachment.token);
      expect(bytes?.toString('base64')).toBe(preview);
      const { width, height, data } = PNG.sync.read(Buffer.from(preview, 'base64'));
      expect(width / height).toBeCloseTo(2);
      const pixel = (x: number, y: number) =>
        data.readUInt32BE((Math.round(y * (height - 1)) * width + Math.round(x * (width - 1))) * 4);
      expect(pixel(0.71, 0.49)).toBe(0x215743ff);
      expect(pixel(0.71, 0.535)).toBe(0xf01826ff);
      expect(pixel(0.71, 0.445)).toBe(0xf01826ff);
    } finally {
      store.close();
      await driver.close();
      await site.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('keeps the same profile and page across takeover and approved reclaim', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-'));
    const page = await listen(
      '<title>Fauve page</title><button id="go" onclick="this.textContent=\'Clicked\'">Go</button><input id="box" />',
    );
    const allowAll = async (): Promise<boolean> => false;
    const driver = createBrowserDriver(
      dir,
      (profile) => launchChromiumPage(profile, { allowPrivate: true }),
      allowAll,
    );
    try {
      const opened = await driver.navigate(botId, page.url);
      expect(opened).toBe(page.url);
      await driver.click(botId, '#go');
      await driver.fill(botId, '#box', 'hello');
      expect(driver.status(botId).phase).toBe('running');
      expect(driver.status(botId).profilePath).toBe(path.join(dir, botId));
      driver.takeover(botId);
      await expect(driver.navigate(botId, page.url)).rejects.toThrow('The browser is taken over');
      const mcp = createBrowserMcp(driver, 'http://127.0.0.1:9');
      const { turn } = mcp.attach(botId, async () => true);
      expect((await callTool(mcp, turn, 'browser_read')).isError).toBe(true);
      expect((await callTool(mcp, turn, 'browser_reclaim')).isError).toBe(false);
      expect((await callTool(mcp, turn, 'browser_read')).text).toContain('Clicked');
    } finally {
      await driver.close();
      await page.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('what a website sees of a bot browser', () => {
  it('sees a plain Chrome in the page, in a worker, and in the request headers', async () => {
    const { seen, headers } = await visit();
    expect(seen.userAgent).toMatch(/ Chrome\/\d+\.0\.0\.0 /);
    expect(seen.userAgent).not.toContain('Headless');
    expect(seen.worker.userAgent).toBe(seen.userAgent);
    expect(seen.webdriver).toBe(false);
    expect(seen.brands.join()).not.toContain('Headless');
    expect(headers['user-agent']).toBe(seen.userAgent);
    expect(headers['sec-ch-ua']).toMatch(/"(Google Chrome|Chromium)";v="\d+"/);
    expect(headers['sec-ch-ua']).not.toContain('Headless');
  }, 30_000);

  it('does not show that the DevTools protocol drives it, in the page or in a worker', async () => {
    const { seen } = await visit();
    expect(seen.protocolSeen).toBe(false);
    expect(seen.worker.protocolSeen).toBe(false);
  }, 30_000);

  it("gives this host's own client hints, not ones guessed from the user agent", async () => {
    const host = await hostHints();
    const { seen, headers } = await visit();
    expect(seen.architecture).toBe(host.architecture);
    expect(seen.worker.architecture).toBe(host.architecture);
    expect(headers['sec-ch-ua-arch']).toBe(`"${host.architecture}"`);
    expect(seen.platformVersion).toBe(host.platformVersion);
    expect(seen.worker.platformVersion).toBe(host.platformVersion);
    expect(headers['sec-ch-ua-platform-version']).toBe(`"${host.platformVersion}"`);
    expect(seen.bitness).toBe(host.bitness);
    expect(seen.worker.bitness).toBe(host.bitness);
    expect(headers['sec-ch-ua-bitness']).toBe(`"${host.bitness}"`);
    expect(seen.fullVersion).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  }, 30_000);

  it('has a window on a larger screen, not a bare automation viewport', async () => {
    const { seen } = await visit();
    expect(seen.screen).toEqual([1920, 1080]);
    expect(seen.outer).toEqual([1440, 900]);
    expect(seen.inner[0]).toBe(1440);
    expect(seen.inner).not.toEqual([1280, 720]);
    expect(seen.pixelRatio).toBe(2);
  }, 30_000);

  it('names no headless browser in its headers when only the headless shell is there', async () => {
    const { seen, headers } = await visit(['chromium-headless-shell']);
    expect(seen.userAgent).not.toContain('Headless');
    expect(seen.brands).toContain('Google Chrome');
    expect(headers['sec-ch-ua']).toContain('"Google Chrome"');
    expect(headers['sec-ch-ua']).not.toContain('Headless');
    expect(seen.protocolSeen).toBe(false);
  }, 30_000);

  it('warns on stderr when the headless shell is the browser, and only then', async () => {
    const written = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      await visit(['chromium-headless-shell']);
      const warnings = (): string[] =>
        written.mock.calls
          .map((call) => String(call[0]))
          .filter((line) => /headless shell/.test(line));
      expect(warnings()).toHaveLength(1);
      expect(warnings()[0]).toContain('Install Google Chrome');
      written.mockClear();
      await visit(browserChannels.filter((channel) => channel !== 'chromium-headless-shell'));
      expect(warnings()).toHaveLength(0);
    } finally {
      written.mockRestore();
    }
  }, 60_000);

  it('gives a frame from another site, and a frame inside it, the client hints of the page', async () => {
    const host = await hostHints();
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-frame-'));
    const readHints = `navigator.userAgentData
      .getHighEntropyValues(['architecture', 'bitness', 'platformVersion'])
      .then((high) => [high.architecture, high.bitness, high.platformVersion].join('/'))`;
    const report = (name: string): string => `<script>
      ${readHints}.then((hints) => top.postMessage('${name}=' + hints, '*'));
    </script>`;
    const site = createServer((req, res) => {
      const port = req.socket.localPort ?? 0;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (req.url === '/inner') {
        res.end(report('inner'));
      } else if (req.url === '/outer') {
        res.end(`${report('outer')}<iframe src="http://127.0.0.1:${port}/inner"></iframe>`);
      } else {
        res.end(`<html><body><p id="out"></p><script>
          const read = [];
          addEventListener('message', async (event) => {
            read.push(event.data);
            if (read.length < 2) return;
            document.getElementById('out').textContent = JSON.stringify({
              frames: read.sort(),
              page: await ${readHints},
            }) + ' end';
          });
        </script><iframe src="http://localhost:${port}/outer"></iframe></body></html>`);
      }
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const address = site.address();
    const port = address !== null && typeof address !== 'string' ? address.port : 0;
    const page = await launchChromiumPage(dir, { allowPrivate: true });
    try {
      await page.goto(`http://127.0.0.1:${port}/`);
      await expect.poll(() => page.text(), { timeout: 10_000 }).toContain(' end');
      const read = JSON.parse((await page.text()).replace(' end', '')) as {
        frames: string[];
        page: string;
      };
      expect(read.page).toBe([host.architecture, host.bitness, host.platformVersion].join('/'));
      expect(read.frames).toEqual([`inner=${read.page}`, `outer=${read.page}`]);
    } finally {
      await page.close();
      await new Promise<void>((resolve) => site.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('still gives a new frame the client hints after many short-lived frames', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-churn-'));
    const site = createServer((req, res) => {
      const port = req.socket.localPort ?? 0;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (req.url === '/frame') {
        res.end(`<script>
          navigator.userAgentData.getHighEntropyValues(['architecture', 'platformVersion'])
            .then((high) => top.postMessage(high.architecture + ' ' + high.platformVersion, '*'));
        </script>`);
      } else if (req.url === '/empty') {
        res.end('');
      } else {
        res.end(`<html><body><p id="out"></p><script>
          addEventListener('message', async (event) => {
            const high = await navigator.userAgentData.getHighEntropyValues(
              ['architecture', 'platformVersion']);
            document.getElementById('out').textContent = JSON.stringify({
              frame: event.data,
              page: high.architecture + ' ' + high.platformVersion,
            }) + ' end';
          });
          const add = (path) => {
            const frame = document.createElement('iframe');
            frame.src = 'http://localhost:${port}' + path;
            document.body.append(frame);
            return frame;
          };
          (async () => {
            for (let count = 0; count < 150; count += 1) {
              const frame = add('/empty');
              await new Promise((resolve) => setTimeout(resolve, count % 40));
              frame.remove();
            }
            await new Promise((resolve) => setTimeout(resolve, 500));
            add('/frame');
          })();
        </script></body></html>`);
      }
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const address = site.address();
    const port = address !== null && typeof address !== 'string' ? address.port : 0;
    const page = await launchChromiumPage(dir, { allowPrivate: true });
    try {
      await page.goto(`http://127.0.0.1:${port}/`);
      await expect.poll(() => page.text(), { timeout: 20_000 }).toContain(' end');
      const read = JSON.parse((await page.text()).replace(' end', '')) as {
        frame: string;
        page: string;
      };
      expect(read.frame).toBe(read.page);
    } finally {
      await page.close();
      await new Promise<void>((resolve) => site.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  }, 40_000);

  it("keeps a site's storage apart when another site embeds it, as Chrome does", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-partition-'));
    const site = createServer((req, res) => {
      const port = req.socket.localPort ?? 0;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (req.url === '/inner') {
        res.end(`<script>
          top.postMessage(String(localStorage.getItem('mark')), '*');
        </script>`);
      } else if (req.url === '/middle') {
        res.end(`<iframe src="http://127.0.0.1:${port}/inner"></iframe>`);
      } else {
        res.end(`<html><body><p id="out"></p><script>
          localStorage.setItem('mark', 'set by the top page');
          addEventListener('message', (event) => {
            document.getElementById('out').textContent = 'inner read: ' + event.data;
          });
        </script><iframe src="http://localhost:${port}/middle"></iframe></body></html>`);
      }
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const address = site.address();
    const port = address !== null && typeof address !== 'string' ? address.port : 0;
    const page = await launchChromiumPage(dir, { allowPrivate: true });
    try {
      await page.goto(`http://127.0.0.1:${port}/`);
      await expect.poll(() => page.text(), { timeout: 10_000 }).toContain('inner read: ');
      expect(await page.text()).toContain('inner read: null');
    } finally {
      await page.close();
      await new Promise<void>((resolve) => site.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('is a plain Chrome to the browser itself, which signs its user agent for Google', async () => {
    const identity = await pickBrowser(browserChannels);
    const browser = await chromium.launch({
      channel: identity.channel,
      headless: true,
      args: [...browserArgs(identity.userAgent), '--host-resolver-rules=MAP * ~NOTFOUND'],
    });
    try {
      const session = await browser.newBrowserCDPSession();
      const { userAgent } = await session.send('Browser.getVersion');
      expect(userAgent).toBe(identity.userAgent);
      expect(userAgent).not.toContain('Headless');
    } finally {
      await browser.close();
    }
  }, 30_000);

  it('falls back to the next browser when the first one is not installed', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-fallback-'));
    const page = await launchChromiumPage(dir, {
      allowPrivate: true,
      channels: ['not-an-installed-browser', ...browserChannels],
    });
    try {
      await page.goto('data:text/html,<title>Fallback</title>');
      expect(await page.title()).toBe('Fallback');
    } finally {
      await page.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("the owner's live view in a real browser", () => {
  it('casts sharp frames and takes typed text from a minimized window', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-window-'));
    const page = await listen(
      '<body style="margin:0"><input oninput="out.textContent = this.value" style="position:absolute;left:0;top:0;width:400px;height:100px" /><p id="out" style="margin-top:200px"></p></body>',
    );
    const lines: string[] = [];
    const driver = createBrowserDriver(
      dir,
      (profile) =>
        launchChromiumPage(profile, {
          allowPrivate: true,
          window: 'minimized',
          log: (line) => lines.push(line),
        }),
      async () => false,
    );
    try {
      await driver.navigate(botId, page.url);
      const frames: LiveFrame[] = [];
      const leave = await driver.watch(botId, {
        frame: (frame) => frames.push(frame),
        end: () => undefined,
      });
      await expect.poll(() => frames.length, { timeout: 10_000 }).toBeGreaterThan(0);
      driver.takeover(botId);
      await driver.input(botId, { kind: 'viewport', width: 900, height: 600 });
      await expect
        .poll(() => jpegSize(frames.at(-1)?.jpeg ?? ''), { timeout: 10_000 })
        .toEqual([1800, 1200]);
      await driver.input(botId, { kind: 'click', x: 0.4, y: 0.1 });
      await driver.input(botId, { kind: 'text', text: 'typed in a window' });
      driver.release(botId);
      expect((await driver.read(botId)).text).toContain('typed in a window');
      expect(lines.filter((line) => /failed to start as a window/.test(line))).toHaveLength(
        hostHasScreen ? 0 : 1,
      );
      expect(lines).not.toContain('The bot browser window may still be visible on the host.');
      leave();
    } finally {
      await driver.close();
      await page.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('streams JPEG frames and takes a click and typed text while taken over', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-live-'));
    const page = await listen(
      '<body style="margin:0"><input oninput="out.textContent = this.value" style="position:absolute;left:0;top:0;width:400px;height:100px" /><p id="out" style="margin-top:200px"></p></body>',
    );
    const driver = createBrowserDriver(
      dir,
      (profile) => launchChromiumPage(profile, { allowPrivate: true }),
      async () => false,
    );
    try {
      await driver.navigate(botId, page.url);
      const frames: LiveFrame[] = [];
      const leave = await driver.watch(botId, {
        frame: (frame) => frames.push(frame),
        end: () => undefined,
      });
      await expect.poll(() => frames.length, { timeout: 10_000 }).toBeGreaterThan(0);
      expect(Buffer.from(frames[0]?.jpeg ?? '', 'base64').subarray(0, 2)).toEqual(
        Buffer.from([0xff, 0xd8]),
      );
      const [panelWidth = 0, panelHeight = 0] = jpegSize(frames[0]?.jpeg ?? '');
      expect(panelWidth).toBeGreaterThan(0);
      expect(panelWidth).toBeLessThanOrEqual(1280);
      expect(panelHeight).toBeLessThanOrEqual(800);
      expect(frames.at(-1)?.url).toBe(page.url);
      driver.takeover(botId);
      await Promise.all([
        driver.input(botId, { kind: 'viewport', width: 1000, height: 700 }),
        driver.input(botId, { kind: 'viewport', width: 900, height: 600 }),
      ]);
      await expect
        .poll(() => jpegSize(frames.at(-1)?.jpeg ?? ''), { timeout: 10_000 })
        .toEqual([1800, 1200]);
      await driver.input(botId, { kind: 'click', x: 0.4, y: 0.1 });
      await driver.input(botId, { kind: 'text', text: 'typed by the owner' });
      driver.release(botId);
      expect((await driver.read(botId)).text).toContain('typed by the owner');
      driver.takeover(botId);
      await driver.input(botId, { kind: 'reload' });
      driver.release(botId);
      expect((await driver.read(botId)).text).not.toContain('typed by the owner');
      leave();
    } finally {
      await driver.close();
      await page.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("the owner's scroll in a real browser", () => {
  it('scrolls the page and a box under the pointer, and leaves the other one', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-scroll-'));
    const page = await listen(`<body style="margin:0">
      <div style="height:3000px">top of the page</div>
      <div id="box" style="position:fixed;left:80px;top:80px;width:240px;height:180px;overflow:auto">
        <div style="height:2400px">inside the box</div>
      </div>
      <p id="out" style="position:fixed;left:0;bottom:0"></p>
      <script>
        const box = document.getElementById('box');
        const out = document.getElementById('out');
        const report = () => {
          const root = document.scrollingElement || document.documentElement;
          out.textContent = 'doc=' + Math.round(root.scrollTop) + ' box=' + Math.round(box.scrollTop);
        };
        document.addEventListener('scroll', report, true);
        box.addEventListener('scroll', report);
      </script>
    </body>`);
    const driver = createBrowserDriver(
      dir,
      (profile) => launchChromiumPage(profile, { allowPrivate: true }),
      async () => false,
    );
    try {
      await driver.navigate(botId, page.url);
      driver.takeover(botId);
      await driver.input(botId, { kind: 'viewport', width: 800, height: 600 });
      await driver.input(botId, { kind: 'scroll', x: 0.02, y: 0.02, dx: 0, dy: 450 });
      await driver.input(botId, { kind: 'scroll', x: 0.25, y: 170 / 600, dx: 0, dy: 350 });
      driver.release(botId);
      await expect
        .poll(
          async () => {
            const found = (await driver.read(botId)).text.match(/doc=(\d+) box=(\d+)/);
            return Number(found?.[1] ?? 0) > 100 && Number(found?.[2] ?? 0) > 100;
          },
          { timeout: 2_000 },
        )
        .toBe(true);
    } finally {
      await driver.close();
      await page.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("a bot browser's tabs", () => {
  it('shows a page a site pops up as its own tab, in view, and switches between them', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-tabs-'));
    const site = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        req.url === '/popup'
          ? '<title>Sign in</title><p>popup body</p>'
          : '<title>Outer</title><button id="open" onclick="window.open(\'/popup\', \'_blank\')">Open</button>',
      );
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const address = site.address();
    const port = address !== null && typeof address !== 'string' ? address.port : 0;
    const page = await launchChromiumPage(dir, { allowPrivate: true });
    try {
      await page.goto(`http://127.0.0.1:${port}/`);
      await expect.poll(() => page.tabs?.list().tabs.length).toBe(1);
      await expect.poll(() => page.tabs?.list().tabs[0]?.title).toBe('Outer');
      expect(page.tabs?.list().activeId).toBe(page.tabs?.list().tabs[0]?.id);

      const frames: LiveFrame[] = [];
      const order: string[] = [];
      const stopTabs = page.tabs!.onChange((list) => {
        if (list.activeId !== null) {
          order.push(`tabs:${list.activeId}`);
        }
      });
      const stopCast = await page.live!.screencast((frame) => {
        frames.push(frame);
        if (frame.tabId !== undefined) {
          order.push(`frame:${frame.tabId}`);
        }
      });
      try {
        await page.click('#open');
        await expect.poll(() => page.tabs?.list().tabs.length).toBe(2);
        await expect.poll(() => page.tabs?.list().tabs[1]?.title).toBe('Sign in');
        const opened = page.tabs!.list();
        const popup = opened.tabs[1]!;
        expect(popup.url).toBe(`http://127.0.0.1:${port}/popup`);
        expect(opened.activeId).toBe(popup.id);
        expect(await page.title()).toBe('Sign in');
        await expect.poll(() => frames.at(-1)?.tabId).toBe(popup.id);
        await expect.poll(() => frames.at(-1)?.url).toBe(popup.url);

        const outer = opened.tabs[0]!;
        const switchedAt = order.length;
        await page.tabs!.select(outer.id);
        expect(page.tabs!.list().activeId).toBe(outer.id);
        expect(await page.title()).toBe('Outer');
        expect(await page.url()).toContain('/');
        await expect.poll(() => frames.at(-1)?.tabId).toBe(outer.id);
        await expect.poll(() => frames.at(-1)?.url).toBe(`http://127.0.0.1:${port}/`);
        // A delayed title notification can repeat the active tab after its first frame.
        const namedAt = order.indexOf(`tabs:${outer.id}`, switchedAt);
        const drawnAt = order.indexOf(`frame:${outer.id}`, switchedAt);
        expect(namedAt).toBeGreaterThanOrEqual(0);
        expect(drawnAt).toBeGreaterThan(namedAt);

        await page.tabs!.close(popup.id);
        expect(page.tabs!.list().tabs.map((tab) => tab.id)).toEqual([outer.id]);
        expect(page.tabs!.list().activeId).toBe(outer.id);

        await page.tabs!.open();
        expect(page.tabs!.list().tabs).toHaveLength(2);
        expect(page.tabs!.list().activeId).not.toBe(outer.id);
      } finally {
        await stopCast();
        stopTabs();
      }
    } finally {
      await page.close();
      await new Promise<void>((resolve) => site.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("a bot browser's private-address block", () => {
  it('keeps a page load, a script fetch, a redirect, and a WebSocket off loopback', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-block-'));
    let hits = 0;
    const gateway = createServer((_req, res) => {
      hits += 1;
      res.end('gateway data');
    });
    gateway.on('upgrade', (_req, socket) => {
      hits += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
    const address = gateway.address();
    const port = address !== null && typeof address !== 'string' ? address.port : 0;
    const page = await launchChromiumPage(dir);
    try {
      await page.goto(`http://127.0.0.1:${port}/v1/settings`).catch(() => undefined);
      expect(await page.text()).not.toContain('gateway data');
      const script = [
        `fetch('http://127.0.0.1:${port}/a').catch(() => {});`,
        `fetch('http://localhost:${port}/b').catch(() => {});`,
        `new WebSocket('ws://127.0.0.1:${port}/c');`,
        `location.href = 'http://[::1]:${port}/d';`,
      ].join('');
      await page
        .goto(`data:text/html,<script>${encodeURIComponent(script)}</script>`)
        .catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(hits).toBe(0);
    } finally {
      await page.close();
      await new Promise<void>((resolve) => gateway.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('fauve-browser tool with a real browser', () => {
  it('loads a page and reports a title and a url that is not about:blank', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-tool-'));
    const page = await listen('<title>Fixture Title</title>fixture body');
    const driver = createBrowserDriver(
      dir,
      (profile) => launchChromiumPage(profile, { allowPrivate: true }),
      async () => false,
    );
    const mcp = createBrowserMcp(driver, 'http://127.0.0.1:9');
    const { turn } = mcp.attach(botId, async () => true);
    try {
      const reply = (await mcp.answer(
        botId,
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'browser_open', arguments: { url: page.url } },
        },
        turn,
      )) as { result: { isError: boolean; content: { text: string }[] } };
      const text = reply.result.content[0]?.text ?? '';
      expect(reply.result.isError).toBe(false);
      expect(text).toContain('Title: Fixture Title');
      expect(text).toContain('fixture body');
      expect(text).toContain(`Address: ${page.url}`);
      expect(text).not.toContain('about:blank');
    } finally {
      await driver.close();
      await page.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('loads https://example.com when this host can reach it', async (context) => {
    const reachable = await fetch('https://example.com/', { signal: AbortSignal.timeout(4_000) })
      .then((response) => response.ok)
      .catch(() => false);
    if (!reachable) {
      context.skip();
      return;
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-example-'));
    const driver = createBrowserDriver(dir, launchChromiumPage, async () => false);
    const mcp = createBrowserMcp(driver, 'http://127.0.0.1:9');
    const { turn } = mcp.attach(botId, async () => true);
    try {
      const reply = (await mcp.answer(
        botId,
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'browser_open', arguments: { url: 'https://example.com/' } },
        },
        turn,
      )) as { result: { isError: boolean; content: { text: string }[] } };
      const text = reply.result.content[0]?.text ?? '';
      expect(reply.result.isError).toBe(false);
      expect(text).toContain('Title: Example Domain');
      expect(text).toContain('Address: https://example.com/');
      expect(text).not.toContain('about:blank');
    } finally {
      await driver.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

const lateShell = `<title>Late feed</title><body><div id="app">Loading…</div><button id="more">More</button>
<script>
  const app = document.getElementById('app');
  const render = async (path) => {
    const items = await (await fetch(path)).json();
    for (const item of items) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const p = document.createElement('p');
      p.textContent = item;
      app.append(p);
    }
  };
  render('/late').then(() => { app.firstChild.textContent = 'Feed:'; });
  document.getElementById('more').addEventListener('click', () => render('/later'));
</script></body>`;

describe("a bot browser's read of a page that renders late", () => {
  it('reads the content of a slow page once it has rendered, on open and after a click', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-late-'));
    const site = await serve({
      '/': html(lateShell),
      '/late': delayed(1_200, json(['first post', 'second post', 'third post'])),
      '/later': delayed(800, json(['older post'])),
    });
    const { mcp, turn, close } = realBrowserMcp(dir);
    try {
      const opened = await callTool(mcp, turn, 'browser_open', { url: site.url });
      expect(opened.isError).toBe(false);
      expect(opened.text).toContain('Feed:');
      expect(opened.text).toContain('third post');
      expect(opened.text).not.toContain('Loading…');
      const clicked = await callTool(mcp, turn, 'browser_click', { selector: '#more' });
      expect(clicked.isError).toBe(false);
      expect(clicked.text).toContain('older post');
    } finally {
      await close();
      await site.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('reads a page that never settles once the bounded wait runs out', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-busy-'));
    const site = await serve({
      '/': html(`<title>Busy</title><body><p>Live ticker</p><p id="tick">0</p><script>
        fetch('/forever').catch(() => undefined);
        let n = 0;
        setInterval(() => { document.getElementById('tick').textContent = String(++n); }, 100);
      </script></body>`),
      '/forever': () => undefined,
    });
    const limits: SettleLimits = { totalMs: 3_000, networkIdleMs: 1_000, quietMs: 500 };
    const { mcp, turn, close } = realBrowserMcp(dir, limits);
    try {
      await callTool(mcp, turn, 'browser_open', { url: site.url });
      const started = Date.now();
      const read = await callTool(mcp, turn, 'browser_read');
      const took = Date.now() - started;
      expect(read.isError).toBe(false);
      expect(read.text).toContain('Live ticker');
      expect(took).toBeGreaterThanOrEqual(limits.totalMs - 500);
      expect(took).toBeLessThan(limits.totalMs + 2_000);
    } finally {
      await close();
      await site.close({ force: true });
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('reads at once a page that has already rendered', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-still-'));
    const site = await serve({ '/': html('<title>Still</title><body>Plain page</body>') });
    const { mcp, turn, close } = realBrowserMcp(dir);
    try {
      await callTool(mcp, turn, 'browser_open', { url: site.url });
      const started = Date.now();
      const read = await callTool(mcp, turn, 'browser_read');
      expect(read.text).toContain('Plain page');
      expect(Date.now() - started).toBeLessThan(3_000);
    } finally {
      await close();
      await site.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("a bot browser's sound", () => {
  it('plays an autoplaying audio and video muted, and mutes them again when the page unmutes', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-mute-'));
    const site = await serve({
      '/': html(`<title>Media</title><body><p id="audio">audio waiting</p><p id="video">video waiting</p>
        <audio id="a" src="/tone.wav" autoplay loop></audio>
        <video id="v" src="/tone.wav" autoplay loop></video>
        <script>
          for (const [id, el] of [['audio', document.getElementById('a')], ['video', document.getElementById('v')]]) {
            el.addEventListener('playing', () => {
              const first = el.muted;
              // The page tries to turn its sound on.
              el.muted = false;
              el.volume = 1;
              setTimeout(() => {
                document.getElementById(id).textContent =
                  id + ' playing, muted at start ' + first + ', muted after unmute ' + el.muted;
              }, 300);
            }, { once: true });
          }
        </script></body>`),
      '/tone.wav': (_req, res) => {
        res.writeHead(200, { 'content-type': 'audio/wav' });
        res.end(toneWav());
      },
    });
    const { mcp, turn, close } = realBrowserMcp(dir);
    try {
      await callTool(mcp, turn, 'browser_open', { url: site.url });
      await expect
        .poll(async () => (await callTool(mcp, turn, 'browser_read')).text, { timeout: 15_000 })
        .toMatch(/video playing, muted at start true, muted after unmute true/);
      const read = await callTool(mcp, turn, 'browser_read');
      expect(read.text).toContain('audio playing, muted at start true, muted after unmute true');
    } finally {
      await close();
      await site.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('starts every browser with its sound off, headless or windowed', async () => {
    expect(browserArgs('UA')).toContain('--mute-audio');
    expect(browserArgs('UA', { windowed: true })).toContain('--mute-audio');
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-muted-'));
    const page = await launchChromiumPage(dir, { allowPrivate: true });
    try {
      await page.goto('chrome://version/');
      expect(await page.text()).toContain('--mute-audio');
    } finally {
      await page.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

type Route = (req: IncomingMessage, res: ServerResponse) => void;

const html =
  (body: string): Route =>
  (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html>${body}</html>`);
  };

const json =
  (value: unknown): Route =>
  (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(value));
  };

const delayed =
  (ms: number, route: Route): Route =>
  (req, res) => {
    setTimeout(() => route(req, res), ms);
  };

function serve(
  routes: Record<string, Route>,
): Promise<{ url: string; close: (options?: { force?: boolean }) => Promise<void> }> {
  const server = createServer((req, res) => {
    const route = routes[new URL(req.url ?? '/', 'http://x').pathname];
    if (route === undefined) {
      res.writeHead(404).end();
      return;
    }
    route(req, res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        throw new Error('page did not bind');
      }
      resolve({
        url: `http://127.0.0.1:${address.port}/`,
        close: (options = {}) =>
          new Promise((done, reject) => {
            if (options.force === true) {
              server.closeAllConnections();
            }
            server.close((error) => (error ? reject(error) : done()));
          }),
      });
    });
  });
}

function realBrowserMcp(dir: string, settle?: SettleLimits) {
  const driver = createBrowserDriver(
    dir,
    (profile) => launchChromiumPage(profile, { allowPrivate: true, ...(settle ? { settle } : {}) }),
    async () => false,
  );
  const mcp = createBrowserMcp(driver, 'http://127.0.0.1:9');
  const { turn } = mcp.attach(botId, async () => true);
  return { mcp, turn, close: () => driver.close() };
}

async function callTool(
  mcp: ReturnType<typeof createBrowserMcp>,
  turn: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError: boolean; text: string; image?: string }> {
  const reply = (await mcp.answer(
    botId,
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    turn,
  )) as { result: { isError: boolean; content: { text?: string; data?: string }[] } };
  return {
    image: reply.result.content[1]?.data,
    isError: reply.result.isError,
    text: reply.result.content[0]?.text ?? '',
  };
}

function toneWav(): Buffer {
  const rate = 8_000;
  const samples = rate;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8_000), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

interface Seen {
  readonly userAgent: string;
  readonly webdriver: boolean;
  readonly protocolSeen: boolean;
  readonly brands: string[];
  readonly architecture: string;
  readonly bitness: string;
  readonly platformVersion: string;
  readonly fullVersion: string;
  readonly screen: number[];
  readonly outer: number[];
  readonly inner: number[];
  readonly pixelRatio: number;
  readonly worker: {
    readonly userAgent: string;
    readonly protocolSeen: boolean;
    readonly architecture: string;
    readonly bitness: string;
    readonly platformVersion: string;
  };
}

async function hostHints(): Promise<ClientHints> {
  const { hints } = await pickBrowser(browserChannels);
  expect(hints.architecture).toBe(process.arch === 'arm64' ? 'arm' : 'x86');
  // Chrome on Linux leaves the platform version empty.
  expect(hints.platformVersion).toMatch(process.platform === 'linux' ? /^$/ : /^\d+(\.\d+)+$/);
  // On Linux x86 a guess from the user agent has both values right, but no bitness.
  expect(hints.bitness).toBe('64');
  return hints;
}

const protocolCheck = `
  let protocolSeen = false;
  Error.prepareStackTrace = () => { protocolSeen = true; return ''; };
  console.log(new Error(''));
  Error.prepareStackTrace = undefined;
`;

const workerScript = `${protocolCheck}
  navigator.userAgentData.getHighEntropyValues(['architecture', 'bitness', 'platformVersion']).then((high) =>
    postMessage({
      userAgent: navigator.userAgent,
      protocolSeen,
      architecture: high.architecture,
      bitness: high.bitness,
      platformVersion: high.platformVersion,
    }));
`;

async function visit(
  channels?: readonly string[],
): Promise<{ seen: Seen; headers: IncomingHttpHeaders }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-identity-'));
  let headers: IncomingHttpHeaders = {};
  const site = createServer((req, res) => {
    headers = req.headers;
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'accept-ch': 'sec-ch-ua-arch, sec-ch-ua-bitness, sec-ch-ua-platform-version',
    });
    res.end(`<html><body><script>
      ${protocolCheck}
      const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(workerScript)}])));
      worker.onmessage = async (event) => {
        const high = await navigator.userAgentData.getHighEntropyValues(
          ['architecture', 'bitness', 'platformVersion', 'uaFullVersion']);
        document.body.textContent = 'seen=' + JSON.stringify({
          userAgent: navigator.userAgent,
          webdriver: navigator.webdriver,
          protocolSeen,
          brands: navigator.userAgentData.brands.map((entry) => entry.brand),
          architecture: high.architecture,
          bitness: high.bitness,
          platformVersion: high.platformVersion,
          fullVersion: high.uaFullVersion,
          screen: [screen.width, screen.height],
          outer: [outerWidth, outerHeight],
          inner: [innerWidth, innerHeight],
          pixelRatio: devicePixelRatio,
          worker: event.data,
        });
      };
    </script></body></html>`);
  });
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
  const address = site.address();
  const port = address !== null && typeof address !== 'string' ? address.port : 0;
  const page = await launchChromiumPage(dir, {
    allowPrivate: true,
    ...(channels === undefined ? {} : { channels }),
  });
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await expect.poll(() => page.text(), { timeout: 10_000 }).toContain('seen=');
    await page.goto(`http://127.0.0.1:${port}/again`);
    await expect.poll(() => page.text(), { timeout: 10_000 }).toContain('seen=');
    return { seen: JSON.parse((await page.text()).replace('seen=', '')) as Seen, headers };
  } finally {
    await page.close();
    await new Promise<void>((resolve) => site.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
}

function listen(body: string): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<html>${body}</html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        throw new Error('page did not bind');
      }
      resolve({
        url: `http://127.0.0.1:${address.port}/`,
        close: () =>
          new Promise((done, reject) => {
            server.close((error) => (error ? reject(error) : done()));
          }),
      });
    });
  });
}

function jpegSize(base64: string): number[] {
  const bytes = Buffer.from(base64, 'base64');
  let at = 2;
  while (at + 9 <= bytes.length) {
    const marker = bytes[at + 1] ?? 0;
    if (marker >= 0xc0 && marker <= 0xc3) {
      return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return [];
}

describe("the bot browser's own switches", () => {
  it('starts without the switches a daily Chrome never has', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-switches-'));
    const page = await launchChromiumPage(dir, { allowPrivate: true });
    try {
      await page.goto('chrome://version/');
      const text = await page.text();
      expect(text).toContain('--user-data-dir');
      for (const flag of ignoredDefaultSwitches) {
        expect(text).not.toContain(flag);
      }
      expect(text).toContain('--disable-sync');
    } finally {
      await page.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('bot browser window', () => {
  it.skipIf(!hostHasScreen)(
    'keeps a window off screen, and again after bringToFront restores it',
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chromium-minimize-'));
      const identity = await pickBrowser(browserChannels);
      const context = await chromium.launchPersistentContext(dir, {
        headless: false,
        channel: identity.channel,
        viewport: null,
        args: browserArgs(identity.userAgent, { windowed: true }),
      });
      try {
        const page = context.pages()[0] ?? (await context.newPage());
        const session = await context.newCDPSession(page);
        const pid = process.platform === 'darwin' ? await browserProcessId(context) : undefined;
        const offScreen = async (): Promise<boolean> => {
          const { bounds } = await session.send('Browser.getWindowForTarget');
          if (bounds.windowState === 'minimized') {
            return true;
          }
          if (pid === undefined) {
            return false;
          }
          const script = `${chromeAppScript(pid)} isChrome && app.isHidden;`;
          return (
            execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], {
              encoding: 'utf8',
              timeout: 2_000,
            }).trim() === 'true'
          );
        };
        expect(await offScreen()).toBe(false);
        await minimizeWindow(session, context);
        await expect.poll(offScreen, { timeout: 5_000 }).toBe(true);
        await page.bringToFront();
        await expect.poll(offScreen, { timeout: 5_000 }).toBe(false);
        await minimizeWindow(session, context);
        await expect.poll(offScreen, { timeout: 5_000 }).toBe(true);

        if (pid !== undefined) {
          await page.bringToFront();
          await expect.poll(offScreen, { timeout: 5_000 }).toBe(false);
          // Simulate Chrome acknowledging setWindowBounds without changing the window.
          const visible = await session.send('Browser.getWindowForTarget');
          const send = vi
            .spyOn(session, 'send')
            .mockResolvedValueOnce(visible)
            .mockResolvedValueOnce({});
          try {
            await minimizeWindow(session, context);
            expect(send).toHaveBeenNthCalledWith(2, 'Browser.setWindowBounds', {
              windowId: visible.windowId,
              bounds: { windowState: 'minimized' },
            });
          } finally {
            send.mockRestore();
          }
          expect((await session.send('Browser.getWindowForTarget')).bounds.windowState).not.toBe(
            'minimized',
          );
          await expect.poll(offScreen, { timeout: 5_000 }).toBe(true);
        }
      } finally {
        await context.close();
        await rm(dir, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it('keeps the window switches and the prompt refusal for a window only', () => {
    const windowed = browserArgs('UA', { windowed: true });
    const headless = browserArgs('UA');
    for (const flag of [
      '--disable-backgrounding-occluded-windows',
      '--deny-permission-prompts',
      '--force-device-scale-factor=2',
    ]) {
      expect(windowed).toContain(flag);
      expect(headless).not.toContain(flag);
    }
  });

  it('opens a window only for a Chrome that has one, and only when asked', () => {
    expect(wantsWindow('minimized', 'chrome')).toBe(true);
    expect(wantsWindow('minimized', 'chromium')).toBe(true);
    expect(wantsWindow('minimized', 'chromium-headless-shell')).toBe(false);
    expect(wantsWindow('headless', 'chrome')).toBe(false);
  });

  it('starts headless and says why when the host has no screen for a window', async () => {
    const tries: boolean[] = [];
    const lines: string[] = [];
    const launched = await launchWindowedOrHeadless(
      true,
      async (headless) => {
        tries.push(headless);
        if (!headless) {
          throw new Error('Missing X server or $DISPLAY\nmore detail');
        }
        return 'context';
      },
      (line) => lines.push(line),
    );
    expect(launched).toEqual({ context: 'context', windowed: false });
    expect(tries).toEqual([false, true]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('failed to start as a window');
    expect(lines[0]).toContain('Google may refuse');
    expect(lines[0]).toContain('(Missing X server or $DISPLAY)');
  });

  it('keeps the window when it opens, and never tries a window when headless is asked', async () => {
    const tries: boolean[] = [];
    const launch = async (headless: boolean): Promise<string> => {
      tries.push(headless);
      return 'context';
    };
    const lines: string[] = [];
    expect(await launchWindowedOrHeadless(true, launch, (line) => lines.push(line))).toEqual({
      context: 'context',
      windowed: true,
    });
    expect(await launchWindowedOrHeadless(false, launch, (line) => lines.push(line))).toEqual({
      context: 'context',
      windowed: false,
    });
    expect(tries).toEqual([false, true]);
    expect(lines).toEqual([]);
  });

  it('lets a failed headless launch fail', async () => {
    await expect(
      launchWindowedOrHeadless(
        true,
        async () => {
          throw new Error('no browser');
        },
        () => undefined,
      ),
    ).rejects.toThrow('no browser');
  });
});
