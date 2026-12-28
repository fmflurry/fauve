import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserCopyMaxLength, browserFrameUrlMaxLength } from '@fauve/shared';
import {
  createBrowserDriver,
  createMemoryBrowserLauncher,
  type BrowserLauncher,
  type BrowserTabList,
  type BrowserTabs,
  type LiveFrame,
} from './browser-driver.js';
import { EchoModelProvider } from './echo-provider.js';
import { emptyMcpBridge } from './mcp-bridge.js';
import { readSelection } from './playwright-page.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const dirs: string[] = [];
let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function livePage() {
  const calls: string[] = [];
  let emit: ((frame: LiveFrame) => void) | null = null;
  let starts = 0;
  let stops = 0;
  let url = 'about:blank';
  const rows: { id: string; title: string; url: string }[] = [
    { id: 'tab-1', title: 'Outer', url: 'about:blank' },
  ];
  let activeId: string | null = 'tab-1';
  let nextTab = 2;
  const selected = { text: '', editable: false };
  const tabListeners = new Set<(list: BrowserTabList) => void>();
  const shown = (): { id: string; title: string; url: string } | undefined =>
    rows.find((row) => row.id === activeId);
  const announce = (): void => {
    const list = tabs.list();
    for (const listener of tabListeners) {
      listener(list);
    }
  };
  const tabs: BrowserTabs = {
    list: () => ({
      tabs: rows.map((row) => ({ ...row })),
      activeId,
    }),
    async select(id) {
      calls.push(`tab-select ${id}`);
      activeId = id;
      announce();
    },
    async close(id) {
      calls.push(`tab-close ${id}`);
      const at = rows.findIndex((row) => row.id === id);
      if (at < 0) {
        throw new Error('That tab is not open');
      }
      rows.splice(at, 1);
      if (activeId === id) {
        activeId = rows[Math.max(0, at - 1)]?.id ?? null;
      }
      announce();
    },
    async open(address) {
      calls.push(`tab-open ${address ?? 'about:blank'}`);
      const id = `tab-${nextTab}`;
      nextTab += 1;
      rows.push({ id, title: '', url: address ?? 'about:blank' });
      activeId = id;
      announce();
    },
    onChange(listener) {
      tabListeners.add(listener);
      return () => {
        tabListeners.delete(listener);
      };
    },
  };
  const launch: BrowserLauncher = async (profile) => {
    const base = await createMemoryBrowserLauncher()(profile);
    const view = { width: 1280, height: 720 };
    return {
      ...base,
      tabs,
      async goto(next) {
        url = next;
        const tab = shown();
        if (tab !== undefined) {
          tab.url = next;
        }
      },
      url: () => shown()?.url ?? url,
      async title() {
        return shown()?.title ?? '';
      },
      async back() {
        calls.push('back');
        url = 'https://example.com/behind';
        const tab = shown();
        if (tab !== undefined) {
          tab.url = url;
        }
      },
      async forward() {
        calls.push('forward');
      },
      async reload() {
        calls.push('reload');
      },
      live: {
        viewport: () => view,
        async screencast(onFrame) {
          starts += 1;
          emit = onFrame;
          return async () => {
            stops += 1;
            emit = null;
          };
        },
        async click(x, y) {
          calls.push(`click ${x} ${y}`);
        },
        async press(key) {
          calls.push(`press ${key}`);
        },
        async insertText(text) {
          calls.push(`text ${text}`);
        },
        async selection() {
          calls.push('selection');
          return { ...selected };
        },
        async wheel(x, y, dx, dy) {
          calls.push(`wheel ${x} ${y} ${dx} ${dy}`);
        },
        async fit(width, height) {
          view.width = width;
          view.height = height;
          calls.push(`fit ${width} ${height}`);
        },
      },
    };
  };
  return {
    launch,
    calls,
    rows,
    select: (text: string, editable = false): void => {
      selected.text = text;
      selected.editable = editable;
    },
    frame: (jpeg: string, urlAt = 'about:blank') =>
      emit?.({ jpeg, url: urlAt, ...(activeId === null ? {} : { tabId: activeId }) }),
    starts: () => starts,
    stops: () => stops,
    popup: (id: string, title: string, address: string): void => {
      rows.push({ id, title, url: address });
      activeId = id;
      const number = Number(id.replace('tab-', ''));
      if (Number.isInteger(number) && number >= nextTab) {
        nextTab = number + 1;
      }
      announce();
    },
    closeEveryTab: (): void => {
      rows.splice(0);
      activeId = null;
      announce();
    },
  };
}

async function driverWith(page: ReturnType<typeof livePage>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-live-'));
  dirs.push(dir);
  return createBrowserDriver(dir, page.launch, async (host) => host === 'intranet.local');
}

describe("the owner's input to a bot's browser", () => {
  it('is refused unless the owner has taken the browser over', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await expect(driver.input(botId, { kind: 'click', x: 0.5, y: 0.5 })).rejects.toThrow(
      'The browser is not taken over',
    );
    await driver.navigate(botId, 'https://example.com/');
    await expect(driver.input(botId, { kind: 'key', key: 'Enter' })).rejects.toThrow(
      'The browser is not taken over',
    );
    driver.takeover(botId);
    driver.release(botId);
    await expect(driver.input(botId, { kind: 'text', text: 'hi' })).rejects.toThrow(
      'The browser is not taken over',
    );
    expect(page.calls).toEqual([]);
  });

  it('scales a click and a scroll to the page viewport, and sends keys and text', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    driver.takeover(botId);
    await driver.input(botId, { kind: 'click', x: 0.5, y: 0.25 });
    await driver.input(botId, { kind: 'scroll', x: 1, y: 0, dx: 0, dy: 300 });
    await driver.input(botId, { kind: 'key', key: 'Shift+Tab' });
    await driver.input(botId, { kind: 'text', text: 'héllo' });
    expect(page.calls).toEqual([
      'click 640 180',
      'wheel 1280 0 0 300',
      'press Shift+Tab',
      'text héllo',
    ]);
  });

  it('drives the page back, forward, and over a reload, for a native browser', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    driver.takeover(botId);
    for (const kind of ['back', 'forward', 'reload'] as const) {
      await driver.input(botId, { kind });
    }
    expect(page.calls).toEqual(['back', 'forward', 'reload']);
    expect(driver.status(botId).lastUrl).toBe('https://example.com/behind');
  });

  it('goes back, forward, and over a reload on a browser with no live view too', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-live-none-'));
    dirs.push(dir);
    const calls: string[] = [];
    const driver = createBrowserDriver(
      dir,
      async (profile) => ({
        ...(await createMemoryBrowserLauncher()(profile)),
        async back() {
          calls.push('back');
        },
        async forward() {
          calls.push('forward');
        },
        async reload() {
          calls.push('reload');
        },
      }),
      async () => false,
    );
    await driver.open(botId);
    for (const kind of ['back', 'forward', 'reload'] as const) {
      await driver.input(botId, { kind });
    }
    expect(calls).toEqual(['back', 'forward', 'reload']);
  });

  it("lays the page out for the owner's own window, so it fills it", async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    driver.takeover(botId);
    await driver.input(botId, { kind: 'viewport', width: 1440, height: 960 });
    expect(page.calls).toEqual(['fit 1440 960']);
    await driver.input(botId, { kind: 'click', x: 1, y: 1 });
    expect(page.calls).toEqual(['fit 1440 960', 'click 1440 960']);
  });

  it('navigates only to a public http or https address', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    driver.takeover(botId);
    await expect(
      driver.input(botId, { kind: 'navigate', url: 'file:///etc/passwd' }),
    ).rejects.toThrow('Browser URL must be http or https');
    await expect(
      driver.input(botId, { kind: 'navigate', url: 'http://intranet.local/' }),
    ).rejects.toThrow('Local and private network addresses are blocked');
    await expect(
      driver.input(botId, { kind: 'navigate', url: 'javascript:alert(1)' }),
    ).rejects.toThrow('Browser URL must be http or https');
    await driver.input(botId, { kind: 'navigate', url: 'https://example.org/a' });
    expect(driver.status(botId)).toMatchObject({
      phase: 'taken_over',
      lastUrl: 'https://example.org/a',
    });
  });

  it('keeps the status address inside the length a client can read', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, `https://example.com/?q=${'é'.repeat(1500)}`);
    const lastUrl = driver.status(botId).lastUrl ?? '';
    expect(lastUrl.length).toBe(browserFrameUrlMaxLength);
    expect(lastUrl.startsWith('https://example.com/?q=')).toBe(true);
  });
});

describe("the owner opening a bot's closed browser", () => {
  it('opens it at about:blank or a public address, already taken over', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    expect(driver.status(botId).phase).toBe('closed');
    await driver.open(botId);
    expect(driver.status(botId)).toMatchObject({ phase: 'taken_over', lastUrl: null });
    await expect(driver.navigate(botId, 'https://example.com/')).rejects.toThrow(
      'The browser is taken over',
    );
    driver.release(botId);
    await driver.open(botId, 'https://example.org/start');
    expect(driver.status(botId)).toMatchObject({
      phase: 'taken_over',
      lastUrl: 'https://example.org/start',
    });
  });

  it('launches once when the owner and the bot open it at the same time, and stays taken over', async () => {
    const page = livePage();
    let launches = 0;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-live-'));
    dirs.push(dir);
    const driver = createBrowserDriver(
      dir,
      async (profile) => {
        launches += 1;
        await held;
        return page.launch(profile);
      },
      async () => false,
    );
    const bot = driver.navigate(botId, 'https://example.com/');
    const owner = driver.open(botId);
    release();
    await owner;
    await expect(bot).rejects.toThrow('The browser is taken over');
    expect(launches).toBe(1);
    expect(driver.status(botId).phase).toBe('taken_over');
    expect(driver.currentUrl(botId)).toBe('about:blank');
  });

  it('is closed again when overlapping owner opens share a launch that fails', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-live-'));
    dirs.push(dir);
    const driver = createBrowserDriver(
      dir,
      async () => {
        await Promise.resolve();
        throw new Error('no chromium');
      },
      async () => false,
    );
    const results = await Promise.allSettled([driver.open(botId), driver.open(botId)]);
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    expect(driver.status(botId).phase).toBe('closed');
  });

  it('reads an address typed with no scheme as https, as a browser does', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.open(botId, ' x.com ');
    expect(driver.status(botId).lastUrl).toBe('https://x.com/');
    await driver.input(botId, { kind: 'navigate', url: 'example.org/a?b=1' });
    expect(driver.status(botId).lastUrl).toBe('https://example.org/a?b=1');
    await driver.input(botId, { kind: 'navigate', url: 'HTTP://example.com' });
    expect(driver.status(botId).lastUrl).toBe('http://example.com/');
    await driver.input(botId, { kind: 'navigate', url: 'http:example.net' });
    expect(driver.status(botId).lastUrl).toBe('http://example.net/');
    await expect(
      driver.input(botId, { kind: 'navigate', url: 'intranet.local/x' }),
    ).rejects.toThrow('Local and private network addresses are blocked');
  });

  it('refuses a private or non-http address before opening anything', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await expect(driver.open(botId, 'http://intranet.local/')).rejects.toThrow(
      'Local and private network addresses are blocked',
    );
    await expect(driver.open(botId, 'file:///etc/passwd')).rejects.toThrow(
      'Browser URL must be http or https',
    );
    expect(driver.status(botId).phase).toBe('closed');
  });
});

describe("the owner's live view of a bot's page", () => {
  it('is refused while the browser is closed', async () => {
    const driver = await driverWith(livePage());
    await expect(
      driver.watch(botId, { frame: () => undefined, end: () => undefined }),
    ).rejects.toThrow('The browser is closed');
  });

  it('shares one screencast, gives a late viewer the last frame, and stops with no viewer', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    const first: LiveFrame[] = [];
    const second: LiveFrame[] = [];
    const leaveFirst = await driver.watch(botId, {
      frame: (f) => first.push(f),
      end: () => undefined,
    });
    page.frame('AAAA', 'https://example.com/');
    const leaveSecond = await driver.watch(botId, {
      frame: (f) => second.push(f),
      end: () => undefined,
    });
    page.frame('BBBB', 'https://example.com/next');
    expect(page.starts()).toBe(1);
    expect(first).toEqual([
      { jpeg: 'AAAA', url: 'https://example.com/', tabId: 'tab-1' },
      { jpeg: 'BBBB', url: 'https://example.com/next', tabId: 'tab-1' },
    ]);
    expect(second).toEqual(first);
    leaveFirst();
    expect(page.stops()).toBe(0);
    leaveSecond();
    await new Promise((resolve) => setImmediate(resolve));
    expect(page.stops()).toBe(1);
  });

  it('ends every viewer when the bot is deleted', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    let ended = false;
    await driver.watch(botId, { frame: () => undefined, end: () => (ended = true) });
    await driver.forget(botId);
    expect(ended).toBe(true);
    expect(page.stops()).toBe(1);
  });
});

describe("the owner's clipboard in a bot's browser (ADR 0237)", () => {
  it('pastes lines and tabs where the page has its focus, only while taken over', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    await expect(driver.input(botId, { kind: 'paste', text: 'a\nb' })).rejects.toThrow(
      'The browser is not taken over',
    );
    driver.takeover(botId);
    await driver.input(botId, { kind: 'paste', text: 'line one\n\tline two', tabId: 'tab-1' });
    expect(page.calls).toEqual(['text line one\n\tline two']);
  });

  it('copies the selection, and cuts it only from a field the owner may edit', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    await expect(driver.copy(botId)).rejects.toThrow('The browser is not taken over');
    driver.takeover(botId);
    page.select('Hello, page');
    expect(await driver.copy(botId)).toEqual({ text: 'Hello, page', truncated: false });
    expect(await driver.copy(botId, { cut: true })).toEqual({
      text: 'Hello, page',
      truncated: false,
    });
    expect(page.calls).toEqual(['selection', 'selection']);
    page.calls.length = 0;
    page.select('draft', true);
    expect(await driver.copy(botId, { cut: true, tabId: 'tab-1' })).toEqual({
      text: 'draft',
      truncated: false,
    });
    expect(page.calls).toEqual(['selection', 'press Delete']);
    page.calls.length = 0;
    page.select('', true);
    expect(await driver.copy(botId, { cut: true })).toEqual({ text: '', truncated: false });
    expect(page.calls).toEqual(['selection']);
  });

  it('caps a long selection and says it did', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    driver.takeover(botId);
    page.select('y'.repeat(browserCopyMaxLength + 5));
    const copied = await driver.copy(botId);
    expect(copied.text.length).toBe(browserCopyMaxLength);
    expect(copied.truncated).toBe(true);
  });

  it('refuses a copy aimed at a tab that is no longer in view', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    driver.takeover(botId);
    page.popup('tab-2', 'Sign in', 'https://example.com/popup');
    page.select('secret-ish', true);
    await expect(driver.copy(botId, { cut: true, tabId: 'tab-1' })).rejects.toThrow(
      'The browser switched to another tab',
    );
    expect(page.calls).toEqual([]);
  });

  it('reads only a well-formed selection answer from a page', () => {
    expect(readSelection({ text: 'a', editable: true, focused: true })).toEqual({
      text: 'a',
      editable: true,
      focused: true,
    });
    expect(readSelection({ text: 'a', editable: 'yes' })).toEqual({
      text: 'a',
      editable: false,
      focused: false,
    });
    expect(readSelection({ text: 7 })).toBeNull();
    expect(readSelection(null)).toBeNull();
    expect(readSelection('a')).toBeNull();
  });
});

describe("the owner's browser tabs", () => {
  it('gives a page a site popped up its own tab in view, and switches, closes, and opens tabs', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    driver.takeover(botId);
    const lists: BrowserTabList[] = [];
    const leave = await driver.watch(botId, {
      frame: () => undefined,
      tabs: (list) => lists.push(list),
      end: () => undefined,
    });
    expect(lists).toHaveLength(1);
    expect(lists[0]?.tabs.map((tab) => tab.id)).toEqual(['tab-1']);
    expect(lists[0]?.activeId).toBe('tab-1');

    page.popup('tab-2', 'Sign in - Google Accounts', 'https://accounts.google.com/');
    expect(lists.at(-1)?.activeId).toBe('tab-2');
    expect(lists.at(-1)?.tabs.at(-1)).toMatchObject({
      id: 'tab-2',
      title: 'Sign in - Google Accounts',
    });
    expect(driver.status(botId).lastUrl).toBe('https://accounts.google.com/');

    await driver.input(botId, { kind: 'tab-select', tabId: 'tab-1' });
    expect(page.calls).toContain('tab-select tab-1');
    expect(lists.at(-1)?.activeId).toBe('tab-1');
    expect(driver.status(botId).lastUrl).toBe('https://example.com/');

    await driver.input(botId, { kind: 'tab-open' });
    expect(page.calls).toContain('tab-open about:blank');
    expect(lists.at(-1)?.tabs).toHaveLength(3);
    expect(lists.at(-1)?.activeId).toBe('tab-3');

    await driver.input(botId, { kind: 'tab-close', tabId: 'tab-2' });
    expect(page.calls).toContain('tab-close tab-2');
    expect(lists.at(-1)?.tabs.map((tab) => tab.id)).toEqual(['tab-1', 'tab-3']);
    leave();
  });

  it('refuses tabs before takeover, and a private or non-http address in a new tab', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    for (const input of [
      { kind: 'tab-select' as const, tabId: 'tab-1' },
      { kind: 'tab-open' as const },
      { kind: 'tab-close' as const, tabId: 'tab-1' },
    ]) {
      await expect(driver.input(botId, input)).rejects.toThrow('The browser is not taken over');
    }
    driver.takeover(botId);
    await expect(
      driver.input(botId, { kind: 'tab-open', url: 'http://intranet.local/' }),
    ).rejects.toThrow('Local and private network addresses are blocked');
    await expect(
      driver.input(botId, { kind: 'tab-open', url: 'file:///etc/passwd' }),
    ).rejects.toThrow('Browser URL must be http or https');
    expect(page.calls.filter((call) => call.startsWith('tab-open'))).toEqual([]);
  });

  it('refuses an input aimed at a tab that is no longer in view', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    driver.takeover(botId);
    page.popup('tab-2', 'Sign in', 'https://accounts.google.com/');
    await expect(
      driver.input(botId, { kind: 'text', text: 'secret', tabId: 'tab-1' }),
    ).rejects.toThrow('The browser switched to another tab');
    expect(page.calls.some((call) => call.startsWith('text '))).toBe(false);
    await driver.input(botId, { kind: 'key', key: 'Enter', tabId: 'tab-2' });
    expect(page.calls).toContain('press Enter');
  });

  it('refuses a navigate whose tab moved during the address lookup', async () => {
    const page = livePage();
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-tab-race-'));
    dirs.push(dir);
    let lookup: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      lookup = resolve;
    });
    let slow = false;
    const driver = createBrowserDriver(dir, page.launch, async () => {
      if (slow) {
        await gate;
      }
      return false;
    });
    await driver.navigate(botId, 'https://example.com/');
    driver.takeover(botId);
    slow = true;
    const navigating = driver.input(botId, {
      kind: 'navigate',
      url: 'https://example.org/',
      tabId: 'tab-1',
    });
    page.popup('tab-2', 'Sign in', 'https://accounts.google.com/');
    lookup();
    await expect(navigating).rejects.toThrow('The browser switched to another tab');
    expect(driver.status(botId).lastUrl).toBe('https://accounts.google.com/');
    await driver.close();
  });

  it('ends the live view and closes the browser when its last tab closes', async () => {
    const page = livePage();
    const driver = await driverWith(page);
    await driver.navigate(botId, 'https://example.com/');
    let ended = false;
    await driver.watch(botId, {
      frame: () => undefined,
      end: () => {
        ended = true;
      },
    });
    page.closeEveryTab();
    expect(ended).toBe(true);
    expect(driver.status(botId).phase).toBe('closed');
    expect(driver.status(botId).lastUrl).toBeNull();
  });
});

async function startGateway(page: ReturnType<typeof livePage>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-live-http-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const browser = createBrowserDriver(path.join(dir, 'profiles'), page.launch, async () => false);
  const server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: '*',
    ids: () => randomUUID(),
    clock: () => new Date(),
    now: () => new Date(),
    rateLimitMax: 1000,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    browser,
    mcp: emptyMcpBridge(),
    approvalTimeoutMs: 5_000,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('gateway test server did not bind a port');
  }
  cleanup = async () => {
    await closeServer(server);
    store.close();
  };
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const created = await fetch(`${baseUrl}/v1/bots`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Browser bot' }),
  });
  const bot = (await created.json()) as { id: string };
  return { baseUrl, browser, botId: bot.id };
}

function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function postInput(baseUrl: string, id: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}/v1/bots/${id}/browser/input`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('browser live routes', () => {
  it('validates input and accepts it only while taken over', async () => {
    const page = livePage();
    const { baseUrl, browser, botId: id } = await startGateway(page);
    await browser.navigate(id, 'https://example.com/');
    const early = await postInput(baseUrl, id, { kind: 'click', x: 0.1, y: 0.1 });
    expect(early.status).toBe(409);
    expect(await early.json()).toMatchObject({ error: { code: 'browser_not_taken_over' } });
    browser.takeover(id);
    for (const bad of [
      { kind: 'click', x: 1.5, y: 0.1 },
      { kind: 'click', x: -0.1, y: 0.1 },
      { kind: 'key', key: 'Meta+q' },
      { kind: 'text', text: 'a\u0007b' },
      { kind: 'scroll', x: 0, y: 0, dx: 0, dy: 99_999 },
      { kind: 'viewport', width: 100, height: 100 },
      { kind: 'viewport', width: 1440, height: 900, extra: true },
      { kind: 'reload', extra: true },
      { kind: 'click', x: 0.1, y: 0.1, extra: true },
    ]) {
      const response = await postInput(baseUrl, id, bad);
      expect(response.status, JSON.stringify(bad)).toBe(400);
    }
    const ok = await postInput(baseUrl, id, { kind: 'click', x: 0.25, y: 0.5 });
    expect(ok.status).toBe(200);
    expect(page.calls).toEqual(['click 320 360']);
    const fitted = await postInput(baseUrl, id, { kind: 'viewport', width: 1440, height: 900 });
    expect(fitted.status).toBe(200);
    for (const kind of ['back', 'forward', 'reload']) {
      expect((await postInput(baseUrl, id, { kind })).status, kind).toBe(200);
    }
    expect(page.calls).toEqual(['click 320 360', 'fit 1440 900', 'back', 'forward', 'reload']);
    const blocked = await postInput(baseUrl, id, { kind: 'navigate', url: 'ftp://example.com' });
    expect(blocked.status).toBe(400);
  });

  it('opens a closed browser for the owner, taken over', async () => {
    const page = livePage();
    const { baseUrl, botId: id } = await startGateway(page);
    const open = (body: unknown): Promise<Response> =>
      fetch(`${baseUrl}/v1/bots/${id}/browser/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await open({ url: 'ftp://example.com/' })).status).toBe(400);
    expect((await open({ url: 1 })).status).toBe(400);
    const opened = await open({ url: 'https://example.com/' });
    expect(opened.status).toBe(200);
    expect(await opened.json()).toMatchObject({
      phase: 'taken_over',
      lastUrl: 'https://example.com/',
    });
    expect((await postInput(baseUrl, id, { kind: 'key', key: 'Tab' })).status).toBe(200);
  });

  it('copies and pastes over HTTP, and never writes the text to a log', async () => {
    const page = livePage();
    const { baseUrl, browser, botId: id } = await startGateway(page);
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    const writes = vi.spyOn(process.stdout, 'write');
    const errors = vi.spyOn(process.stderr, 'write');
    try {
      await browser.navigate(id, 'https://example.com/');
      const copy = (body: unknown): Promise<Response> =>
        fetch(`${baseUrl}/v1/bots/${id}/browser/copy`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      const early = await copy({});
      expect(early.status).toBe(409);
      expect(await early.json()).toMatchObject({ error: { code: 'browser_not_taken_over' } });
      browser.takeover(id);
      expect((await copy({ cut: 'yes' })).status).toBe(400);
      page.select('clipboard-canary-7f3a', true);
      const copied = await copy({ cut: true });
      expect(copied.status).toBe(200);
      expect(await copied.json()).toEqual({ text: 'clipboard-canary-7f3a', truncated: false });
      const pasted = await postInput(baseUrl, id, {
        kind: 'paste',
        text: 'paste-canary-9b2c\nsecond line',
      });
      expect(pasted.status).toBe(200);
      expect(page.calls).toContain('text paste-canary-9b2c\nsecond line');
      const logged = [...logs, writes, errors]
        .flatMap((spy) => spy.mock.calls)
        .map((call) => call.map(String).join(' '))
        .join('\n');
      expect(logged).not.toContain('clipboard-canary');
      expect(logged).not.toContain('paste-canary');
    } finally {
      for (const spy of [...logs, writes, errors]) {
        spy.mockRestore();
      }
    }
  });

  it('rate-limits input per bot', async () => {
    const page = livePage();
    const { baseUrl, browser, botId: id } = await startGateway(page);
    await browser.navigate(id, 'https://example.com/');
    browser.takeover(id);
    const statuses = await Promise.all(
      Array.from({ length: 40 }, () => postInput(baseUrl, id, { kind: 'key', key: 'Tab' })),
    ).then((responses) => responses.map((response) => response.status));
    expect(statuses).toContain(200);
    expect(statuses).toContain(429);
  });

  it('streams frames over SSE and stops the screencast when the viewer leaves', async () => {
    const page = livePage();
    const { baseUrl, browser, botId: id } = await startGateway(page);
    const closed = await fetch(`${baseUrl}/v1/bots/${id}/browser/live`);
    expect(closed.status).toBe(409);
    await browser.navigate(id, 'https://example.com/');
    const controller = new AbortController();
    const response = await fetch(`${baseUrl}/v1/bots/${id}/browser/live`, {
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    page.frame('QUJD', 'https://example.com/docs');
    let text = '';
    while (!text.includes('"type":"browser.frame"')) {
      const chunk = await reader.read();
      text += new TextDecoder().decode(chunk.value);
    }
    expect(text).toContain(
      'data: {"type":"browser.frame","jpeg":"QUJD","url":"https://example.com/docs","tabId":"tab-1"}',
    );
    controller.abort();
    await expect.poll(() => page.stops()).toBe(1);
  });

  it("streams the tabs, puts a popup in view, and takes the owner's tab input", async () => {
    const page = livePage();
    const { baseUrl, browser, botId: id } = await startGateway(page);
    await browser.navigate(id, 'https://example.com/');
    browser.takeover(id);
    const controller = new AbortController();
    const response = await fetch(`${baseUrl}/v1/bots/${id}/browser/live`, {
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const read = async (): Promise<string> => new TextDecoder().decode((await reader.read()).value);

    const first = await read();
    expect(first).toContain('"type":"browser.tabs"');
    expect(first).toContain('"id":"tab-1"');
    expect(first).toContain('"activeId":"tab-1"');

    page.popup('tab-2', 'Sign in - Google Accounts', 'https://accounts.google.com/');
    let text = '';
    for (let attempt = 0; attempt < 10 && !text.includes('"activeId":"tab-2"'); attempt += 1) {
      text += await read();
    }
    expect(text).toContain('"title":"Sign in - Google Accounts"');

    page.popup('tab-3', 'Other', 'https://other.example/cb?code=secret');
    text = '';
    for (let attempt = 0; attempt < 10 && !text.includes('"activeId":"tab-3"'); attempt += 1) {
      text += await read();
    }
    expect(text).toContain('"url":"https://accounts.google.com"');
    expect(text).not.toContain('"url":"https://accounts.google.com/"');
    expect(text).toContain('"url":"https://other.example/cb?code=secret"');

    const selected = await postInput(baseUrl, id, { kind: 'tab-select', tabId: 'tab-1' });
    expect(selected.status).toBe(200);
    expect(((await selected.json()) as { lastUrl: string }).lastUrl).toBe('https://example.com/');
    controller.abort();
  });
});
