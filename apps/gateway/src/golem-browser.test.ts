import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BrowserBackend, GolemTabAnswer, GolemTabEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createBrowserDriver, type BrowserLauncher } from './browser-driver.js';
import { createBrowserMcp, type BrowserStep, type BrowserVault } from './browser-mcp.js';
import { createTabHub, type TabHub } from './browser-tabs.js';
import {
  createExtensionBrowser,
  createGolemBrowser,
  extensionMissingMessage,
  extensionMovedMessage,
  extensionTabGoneMessage,
} from './golem-browser.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const email = 'camille@example.com';
const password = 'hunter2-Tr0ub4dor&3';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const isPrivate = async (host: string): Promise<boolean> =>
  host === 'localhost' || host.startsWith('192.168.');

function fakeExtension(hub: TabHub, deviceId = 'host-chrome') {
  const events: GolemTabEvent[] = [];
  const tab = { url: '', title: '', typed: [] as string[], open: false };
  let next: ((event: GolemTabEvent) => GolemTabAnswer | null) | null = null;
  const page = (): GolemTabAnswer => ({
    ok: true,
    page: { url: tab.url, title: tab.title, text: `Signed in as ${tab.typed.join(' ')}` },
  });
  const leave = hub.connect(
    deviceId,
    'Mac mini Chrome',
    {
      send(event) {
        if (event.type !== 'golem.command') {
          return;
        }
        events.push(event);
        const forced = next?.(event) ?? null;
        const answer = forced ?? run(event);
        queueMicrotask(() => hub.completeGolem(deviceId, event.id, answer));
      },
    },
    { golems: true },
  );
  function run(event: GolemTabEvent): GolemTabAnswer {
    const command = event.command;
    switch (command.kind) {
      case 'open':
        tab.open = true;
        tab.url = command.url;
        tab.title = 'Page';
        return page();
      case 'close':
        tab.open = false;
        return page();
      default:
        if (!tab.open) {
          return { ok: false, code: 'gone', error: 'no tab' };
        }
        if (command.kind !== 'read' && new URL(tab.url).host !== command.host) {
          return { ok: false, code: 'moved', error: 'moved' };
        }
        if (command.kind === 'type') {
          tab.typed.push(command.text);
        }
        return page();
    }
  }
  return {
    events,
    tab,
    leave,
    answerNext(answer: (event: GolemTabEvent) => GolemTabAnswer | null) {
      next = answer;
    },
  };
}

function playwrightLog(log: string[]): BrowserLauncher {
  let address = 'about:blank';
  return async () => ({
    async goto(url) {
      log.push(`playwright goto ${url}`);
      address = url;
    },
    async click(selector) {
      log.push(`playwright click ${selector}`);
    },
    async fill(selector) {
      log.push(`playwright fill ${selector}`);
    },
    async title() {
      return 'Playwright';
    },
    url() {
      return address;
    },
    async text() {
      return 'from playwright';
    },
    async close() {
      return undefined;
    },
  });
}

async function setup(setting: { value: BrowserBackend }) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-golem-browser-'));
  dirs.push(dir);
  const log: string[] = [];
  const hub = createTabHub({ golemAnswerMs: 2_000 });
  const playwright = createBrowserDriver(dir, playwrightLog(log), async () => false);
  const extension = createExtensionBrowser(hub, () => 'Scout', isPrivate);
  const router = createGolemBrowser({ playwright, extension, backend: () => setting.value });
  return { hub, log, extension, router, playwright };
}

describe('golem browser backend choice (ADR 0242)', () => {
  it('reclaims the active private browser without disturbing an extension tab', async () => {
    const setting = { value: 'auto' as BrowserBackend };
    const { hub, playwright, router } = await setup(setting);
    await router.navigate(botId, 'https://example.com/');
    playwright.takeover(botId);
    const chrome = fakeExtension(hub);
    const mcp = createBrowserMcp(router, 'http://127.0.0.1:9');
    const { turn } = mcp.attach(botId, async () => true);
    const reclaim = () =>
      mcp.answer(
        botId,
        {
          id: 1,
          method: 'tools/call',
          params: { name: 'browser_reclaim' },
        },
        turn,
      );
    expect(await reclaim()).toMatchObject({ result: { isError: false } });
    expect((await router.read(botId)).url).toBe('https://example.com/');
    playwright.takeover(botId);
    setting.value = 'extension';
    expect(await reclaim()).toMatchObject({ result: { isError: true } });
    expect(playwright.status(botId).phase).toBe('taken_over');
    expect(chrome.events).toEqual([]);
    chrome.leave();
    await playwright.close();
  });

  it('uses the private browser for screenshots in Auto and honors an explicit extension preference', async () => {
    const setting = { value: 'auto' as BrowserBackend };
    const { hub, router, log } = await setup(setting);
    const chrome = fakeExtension(hub);
    const url = 'https://example.com/';
    await router.navigate(botId, url, { forScreenshot: true });
    expect(router.backendFor(botId)).toBe('playwright');
    expect(log).toEqual(['playwright goto ' + url]);
    setting.value = 'extension';
    await expect(router.navigate(botId, url, { forScreenshot: true })).rejects.toThrow(
      'Auto or Playwright',
    );
    expect(chrome.events).toEqual([]);
    chrome.leave();
  });
  it('auto opens in Playwright with no extension, in the host Chrome once one connects', async () => {
    const setting = { value: 'auto' as BrowserBackend };
    const { hub, log, router } = await setup(setting);
    expect(router.backendFor(botId, true)).toBe('playwright');
    await router.navigate(botId, 'https://example.com/');
    expect(log).toEqual(['playwright goto https://example.com/']);

    const chrome = fakeExtension(hub);
    expect(router.backendFor(botId)).toBe('playwright');
    expect(router.backendFor(botId, true)).toBe('extension');
    await router.navigate(botId, 'https://www.amazon.fr/ax/claim');
    expect(chrome.events.map((event) => event.command)).toEqual([
      { kind: 'open', url: 'https://www.amazon.fr/ax/claim' },
    ]);
    expect(chrome.events[0]).toMatchObject({ botId, botName: 'Scout' });
    expect(router.currentUrl(botId)).toBe('https://www.amazon.fr/ax/claim');
    expect(await router.read(botId, { settled: true })).toMatchObject({
      url: 'https://www.amazon.fr/ax/claim',
    });
    expect(log).toEqual(['playwright goto https://example.com/']);
  });

  it('a panel that does not run golem commands never gets them', async () => {
    const setting = { value: 'auto' as BrowserBackend };
    const { hub, router } = await setup(setting);
    const sent: unknown[] = [];
    hub.connect('laptop', 'MacBook Chrome', { send: (event) => sent.push(event) });
    expect(hub.golemBrowser()).toBeNull();
    expect(router.backendFor(botId, true)).toBe('playwright');
    await router.navigate(botId, 'https://example.com/');
    expect(sent).toEqual([]);
  });

  it('an explicit setting wins at once, and extension with none connected says so', async () => {
    const setting = { value: 'extension' as BrowserBackend };
    const { hub, log, router } = await setup(setting);
    await expect(router.navigate(botId, 'https://example.com/')).rejects.toThrow(
      extensionMissingMessage,
    );
    const chrome = fakeExtension(hub);
    await router.navigate(botId, 'https://example.com/');
    expect(chrome.events).toHaveLength(1);
    setting.value = 'playwright';
    expect(router.currentUrl(botId)).toBeNull();
    await router.navigate(botId, 'https://example.org/');
    expect(log).toEqual(['playwright goto https://example.org/']);
    expect(chrome.events).toHaveLength(1);
  });

  it('a closed panel fails what waited and auto falls back on the next open', async () => {
    const setting = { value: 'auto' as BrowserBackend };
    const { hub, log, router } = await setup(setting);
    const chrome = fakeExtension(hub);
    await router.navigate(botId, 'https://example.com/');
    chrome.answerNext(() => {
      queueMicrotask(() => chrome.leave());
      return null;
    });
    await expect(router.read(botId)).rejects.toThrow(/closed/);
    expect(hub.golemBrowser()).toBeNull();
    await router.navigate(botId, 'https://example.org/');
    expect(log).toEqual(['playwright goto https://example.org/']);
  });

  it('picks the host Chrome whose golem stream opened last', async () => {
    const setting = { value: 'auto' as BrowserBackend };
    const { hub } = await setup(setting);
    fakeExtension(hub, 'first');
    const second = fakeExtension(hub, 'second');
    expect(hub.golemBrowser()).toBe('second');
    second.leave();
    expect(hub.golemBrowser()).toBe('first');
  });
});

describe('extension backend steps', () => {
  it('refuses a private address before the extension hears of it, and a page that lands on one', async () => {
    const setting = { value: 'extension' as BrowserBackend };
    const { hub, router } = await setup(setting);
    const chrome = fakeExtension(hub);
    await expect(router.navigate(botId, 'http://192.168.1.1/')).rejects.toThrow(
      'Local and private network addresses are blocked',
    );
    expect(chrome.events).toEqual([]);
    await router.navigate(botId, 'https://example.com/');
    chrome.answerNext(() => ({
      ok: true,
      page: { url: 'http://localhost:4937/v1/settings', title: 'x', text: 'secret LAN page' },
    }));
    await expect(router.read(botId)).rejects.toThrow('Local and private network addresses');
  });

  it('carries the allowed host on a click and says when the tab moved or closed', async () => {
    const setting = { value: 'extension' as BrowserBackend };
    const { hub, router } = await setup(setting);
    const chrome = fakeExtension(hub);
    await router.navigate(botId, 'https://example.com/');
    await router.click(botId, 'text=Next', 'example.com');
    expect(chrome.events.at(-1)?.command).toEqual({
      kind: 'click',
      selector: 'text=Next',
      host: 'example.com',
    });
    await expect(router.click(botId, 'a', 'other.example')).rejects.toThrow(extensionMovedMessage);
    chrome.tab.open = false;
    await expect(router.click(botId, 'a', 'example.com')).rejects.toThrow(extensionTabGoneMessage);
    expect(router.currentUrl(botId)).toBeNull();
  });

  it('closes the golem’s tab when the golem is forgotten', async () => {
    const setting = { value: 'extension' as BrowserBackend };
    const { hub, extension, router } = await setup(setting);
    const chrome = fakeExtension(hub);
    await router.navigate(botId, 'https://example.com/');
    await extension.forget(botId);
    expect(chrome.events.at(-1)?.command).toEqual({ kind: 'close' });
    expect(router.currentUrl(botId)).toBeNull();
  });
});

describe('fauve-browser secrets with the extension backend', () => {
  const vault = (hosts: readonly string[]): BrowserVault => ({
    values: () => new Map(),
    typable: () =>
      new Map([
        ['SITE_EMAIL', { value: email, hosts }],
        ['SITE_PASSWORD', { value: password, hosts }],
      ]),
  });

  async function golem(hosts: readonly string[]) {
    const setting = { value: 'auto' as BrowserBackend };
    const { hub, router } = await setup(setting);
    const chrome = fakeExtension(hub);
    const mcp = createBrowserMcp(router, 'http://127.0.0.1:4937', undefined, vault(hosts));
    const steps: BrowserStep[] = [];
    const { turn } = mcp.attach(botId, async (step) => {
      steps.push(step);
      return true;
    });
    const call = async (name: string, args: Record<string, unknown> = {}) =>
      (
        (await mcp.answer(
          botId,
          { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
          turn,
        )) as { result: { content: { text: string }[]; isError: boolean } }
      ).result;
    return { chrome, steps, call };
  }

  it('types the value in the host Chrome as a secret, and the golem never sees it', async () => {
    const { chrome, steps, call } = await golem(['www.amazon.fr']);
    await call('browser_open', { url: 'https://www.amazon.fr/ax/claim' });
    const typedEmail = await call('browser_type', {
      selector: '#ap_email',
      text: '{{secrets.SITE_EMAIL}}',
    });
    const typedPassword = await call('browser_type', {
      selector: '#ap_password',
      text: '{{secrets.SITE_PASSWORD}}',
    });
    expect(typedEmail.isError).toBe(false);
    expect(typedPassword.isError).toBe(false);
    const typing = chrome.events.filter((event) => event.command.kind === 'type');
    expect(typing.map((event) => event.command)).toEqual([
      {
        kind: 'type',
        selector: '#ap_email',
        text: email,
        host: 'www.amazon.fr',
        secret: true,
      },
      {
        kind: 'type',
        selector: '#ap_password',
        text: password,
        host: 'www.amazon.fr',
        secret: true,
      },
    ]);
    expect(steps.filter((step) => step.kind === 'browser_type')).toMatchObject([
      { text: '{{secrets.SITE_EMAIL}}' },
      { text: '{{secrets.SITE_PASSWORD}}' },
    ]);
    const page = await call('browser_read');
    const everything = JSON.stringify([typedEmail, typedPassword, page, steps]);
    expect(everything).not.toContain(email);
    expect(everything).not.toContain(password);
    expect(page.content[0]?.text).toContain(
      'Signed in as «secret SITE_EMAIL, masked» «secret SITE_PASSWORD, masked»',
    );
  });

  it('never sends a secret to a page of another host', async () => {
    const { chrome, steps, call } = await golem(['www.amazon.fr']);
    await call('browser_open', { url: 'https://phish.example/login' });
    const refused = await call('browser_type', {
      selector: '#email',
      text: '{{secrets.SITE_EMAIL}}',
    });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toBe(
      'The secret SITE_EMAIL may be typed only on www.amazon.fr, not on phish.example.',
    );
    expect(chrome.events.some((event) => event.command.kind === 'type')).toBe(false);
    expect(steps.some((step) => step.kind === 'browser_type')).toBe(false);
  });

  it('types plain text as no secret', async () => {
    const { chrome, call } = await golem(['www.amazon.fr']);
    await call('browser_open', { url: 'https://www.amazon.fr/' });
    await call('browser_type', { selector: '#q', text: 'usb-c cable' });
    expect(chrome.events.at(-1)?.command).toMatchObject({ text: 'usb-c cable', secret: false });
  });
});

describe('the browser card on each backend (ADR 0256)', () => {
  it('reads the host Chrome tab by its last address and title, with no thumbnail', async () => {
    const setting = { value: 'extension' as BrowserBackend };
    const { hub, router } = await setup(setting);
    fakeExtension(hub);
    expect(await router.glance?.(botId)).toBeNull();
    await router.navigate(botId, 'https://example.com/');
    await router.read(botId);
    expect(await router.glance?.(botId)).toEqual({ url: 'https://example.com/', title: 'Page' });
    expect(await router.thumbnail?.(botId)).toBeNull();
    const card = await createBrowserMcp(router, 'http://127.0.0.1:4937').card(botId);
    expect(card).toEqual({
      open: true,
      url: 'https://example.com/',
      title: 'Page',
      thumbnail: null,
      noThumbnail: 'unavailable',
    });
  });

  it('reads the Playwright page and sends no step to the extension', async () => {
    const setting = { value: 'auto' as BrowserBackend };
    const { hub, log, router } = await setup(setting);
    const chrome = fakeExtension(hub);
    setting.value = 'playwright';
    await router.navigate(botId, 'https://example.com/');
    expect(await router.glance?.(botId)).toEqual({
      url: 'https://example.com/',
      title: 'Playwright',
    });
    expect(await router.thumbnail?.(botId)).toBeNull();
    expect(log).toEqual(['playwright goto https://example.com/']);
    expect(chrome.events).toEqual([]);
  });
});
