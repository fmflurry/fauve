import { tabPilotId } from '@fauve/shared';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { capturedPageKey, type CapturedPage } from '../core/captured-page';
import { connectGateway, type GatewayClient } from '../core/gateway-client';
import { gatewayOriginPattern } from '../core/gateway-url';
import { readPageMessage } from '../core/page-fence';
import { memoryStorage, type GatewaySession } from '../core/session-store';
import { ChatScreen } from './ChatScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const session = {
  baseUrl: 'http://gateway.test',
  token: 't',
  device: { id: 'd1', name: 'Chrome' },
} as unknown as GatewaySession;

function recordingClient(): { client: GatewayClient; sent: string[] } {
  const sent: string[] = [];
  const client = {
    listBots: () => Promise.resolve([{ id: tabPilotId, name: 'Tab Pilot', description: null }]),
    listMessages: () => Promise.resolve([]),
    voiceStatus: () => Promise.reject(new Error('no voice')),
    sendMessage: (_bot: string, content: string) => {
      sent.push(content);
      return new Promise<void>(() => undefined);
    },
  } as unknown as GatewayClient;
  return { client, sent };
}

type Listener = (...args: unknown[]) => void;

let lockChain: Promise<unknown> = Promise.resolve();
Object.defineProperty(navigator, 'locks', {
  configurable: true,
  value: {
    request: (_name: string, run: () => Promise<unknown>) => {
      const next = lockChain.then(run, run);
      lockChain = next.catch(() => undefined);
      return next;
    },
  },
});

function covers(granted: string, wanted: string): boolean {
  const [gScheme, gHost] = granted.split('://');
  const [wScheme, wHost] = wanted.split('://');
  return gScheme === wScheme && (gHost === '*/*' || gHost === wHost);
}

function fakePermissions(granted: boolean) {
  const held = new Set<string>([gatewayOriginPattern(session.baseUrl)]);
  const asked: unknown[] = [];
  const removed: unknown[] = [];
  const api = {
    contains: ({ origins }: { origins: string[] }) =>
      Promise.resolve(origins.every((origin) => [...held].some((h) => covers(h, origin)))),
    request: (request: { origins: string[] }) => {
      asked.push(request);
      if (granted) {
        for (const origin of request.origins) {
          held.add(origin);
        }
      }
      return Promise.resolve(granted);
    },
    remove: (request: { origins: string[] }) => {
      removed.push(request);
      for (const origin of request.origins) {
        for (const h of [...held]) {
          if (covers(origin, h)) {
            held.delete(h);
          }
        }
      }
      return Promise.resolve(true);
    },
  };
  return { api, held, asked, removed };
}

function fakeChrome(session: Record<string, unknown>, granted = true) {
  const listeners = new Set<Listener>();
  const events = { addListener: () => undefined, removeListener: () => undefined };
  const permissions = fakePermissions(granted);
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      session: {
        get: () => Promise.resolve(session),
        set: (items: Record<string, unknown>) => {
          Object.assign(session, items);
          return Promise.resolve();
        },
        remove: () => Promise.resolve(),
      },
      onChanged: {
        addListener: (listener: Listener) => listeners.add(listener),
        removeListener: (listener: Listener) => listeners.delete(listener),
      },
    },
    tabs: {
      query: () =>
        Promise.resolve([
          { id: 7, url: 'https://news.example/story', title: 'A story', active: true },
        ]),
      onActivated: events,
      onUpdated: events,
    },
    windows: { onFocusChanged: events },
    scripting: {
      executeScript: () =>
        Promise.resolve([{ result: { selection: '', text: 'The story text.' } }]),
    },
    permissions: permissions.api,
  };
  return {
    asked: permissions.asked,
    removed: permissions.removed,
    held: permissions.held,
    store: (page: CapturedPage) => {
      for (const listener of listeners) {
        listener({ [capturedPageKey]: { newValue: page } }, 'session');
      }
    },
  };
}

function rightClickPage(capturedAt: string): CapturedPage {
  return {
    url: 'https://shop.example/item',
    title: 'An item',
    selection: '',
    text: 'Price: 12 €',
    textReadable: true,
    capturedAt,
    autoSend: true,
  };
}

describe('ChatScreen page context', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    Element.prototype.scrollIntoView = () => undefined;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function open(client: GatewayClient, attach = false) {
    const storage = memoryStorage();
    await storage.set({ lendTabs: false, attachTab: attach });
    await act(async () => {
      root.render(
        createElement(ChatScreen, { client, session, storage, onForget: () => Promise.resolve() }),
      );
    });
    return storage;
  }

  it('sends a right-click page at once, with no Enter, and keeps the draft', async () => {
    const chrome = fakeChrome({});
    const { client, sent } = recordingClient();
    await open(client);
    const field = container.querySelector('textarea')!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
      setValue.set!.call(field, 'half a thought');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => chrome.store(rightClickPage(new Date().toISOString())));
    expect(sent).toHaveLength(1);
    const message = readPageMessage(sent[0] ?? '');
    expect(message).toMatchObject({
      ownerText: '',
      address: 'https://shop.example/item',
      title: 'An item',
    });
    expect(message?.body).toContain('Price: 12 €');
    expect(field.value).toBe('half a thought');
  });

  it('sends a fresh right-click page found when the panel opens, but not a stale one', async () => {
    fakeChrome({ [capturedPageKey]: rightClickPage(new Date().toISOString()) });
    const fresh = recordingClient();
    await open(fresh.client);
    expect(fresh.sent).toHaveLength(1);

    act(() => root.unmount());
    root = createRoot(container);
    fakeChrome({
      [capturedPageKey]: rightClickPage(new Date(Date.now() - 5 * 60_000).toISOString()),
    });
    const stale = recordingClient();
    await open(stale.client);
    expect(stale.sent).toHaveLength(0);
    expect(container.querySelector('.page-card.queued')).not.toBeNull();
  });

  it('attaches the active tab to every message once turned on', async () => {
    const chrome = fakeChrome({});
    const { client, sent } = recordingClient();
    await open(client);
    const toggle = container.querySelector<HTMLInputElement>('.attach-toggle input')!;
    expect(toggle.checked).toBe(false);
    await act(async () => toggle.click());
    expect(chrome.asked).toEqual([{ origins: ['http://*/*', 'https://*/*'] }]);
    expect(toggle.checked).toBe(true);
    expect(container.querySelector('.attach-chip')?.textContent).toBe('Attached: A story');

    const field = container.querySelector('textarea')!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
      setValue.set!.call(field, 'Is this true?');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(sent).toHaveLength(1);
    expect(readPageMessage(sent[0] ?? '')).toMatchObject({
      ownerText: 'Is this true?',
      address: 'https://news.example/story',
      title: 'A story',
    });
    expect(sent[0]).toContain('The story text.');
  });

  it('stays off when Chrome refuses to read the pages', async () => {
    const chrome = fakeChrome({}, false);
    const { client } = recordingClient();
    await open(client);
    const toggle = container.querySelector<HTMLInputElement>('.attach-toggle input')!;
    await act(async () => toggle.click());
    expect(chrome.asked).toHaveLength(1);
    expect(toggle.checked).toBe(false);
    expect(container.textContent).toContain('Chrome did not allow reading the pages');
  });

  it('sends plain text with the toggle off', async () => {
    fakeChrome({});
    const { client, sent } = recordingClient();
    await open(client);
    const field = container.querySelector('textarea')!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
      setValue.set!.call(field, 'Hello');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(sent).toEqual(['Hello']);
  });

  async function clickToggle() {
    const toggle = container.querySelector<HTMLInputElement>('.attach-toggle input')!;
    await act(async () => toggle.click());
    return toggle;
  }

  it('gives back only the any-page hosts it added, and keeps the gateway host', async () => {
    const chrome = fakeChrome({});
    const { client } = recordingClient();
    await open(client);
    const gateway = gatewayOriginPattern(session.baseUrl);
    expect((await clickToggle()).checked).toBe(true);
    expect(chrome.held.has('http://*/*')).toBe(true);
    const toggle = await clickToggle();
    expect(toggle.checked).toBe(false);
    expect(chrome.removed).toEqual([{ origins: ['http://*/*', 'https://*/*'] }]);
    expect(chrome.removed.flatMap((r) => (r as { origins: string[] }).origins)).not.toContain(
      gateway,
    );
    expect(chrome.asked).toEqual([
      { origins: ['http://*/*', 'https://*/*'] },
      { origins: [gateway] },
    ]);
    expect([...chrome.held]).toEqual([gateway]);
  });

  it('removes nothing it did not add', async () => {
    const chrome = fakeChrome({});
    chrome.held.add('https://*/*');
    const { client } = recordingClient();
    await open(client);
    await clickToggle();
    expect(chrome.asked).toEqual([{ origins: ['http://*/*'] }]);
    await clickToggle();
    expect(chrome.removed).toEqual([{ origins: ['http://*/*'] }]);
    expect(chrome.held.has('https://*/*')).toBe(true);
    expect(chrome.held.has(gatewayOriginPattern(session.baseUrl))).toBe(true);
  });

  it('still reaches a gateway with restricted CORS after the switch goes off', async () => {
    const gatewayBot = {
      id: '0b9a2f4e-5d1c-4c7a-9f3e-2a6b8c0d1e2f',
      name: 'Dora',
      createdAt: '2026-11-27T10:00:00.000Z',
    };
    const chrome = fakeChrome({});
    const requests: string[] = [];
    const fetchFn = (input: RequestInfo | URL): Promise<Response> => {
      requests.push(String(input));
      return [...chrome.held].some((h) => covers(h, gatewayOriginPattern(session.baseUrl)))
        ? Promise.resolve(
            new Response(JSON.stringify({ bots: [gatewayBot] }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          )
        : Promise.reject(new TypeError('Failed to fetch'));
    };
    const storage = memoryStorage();
    const gateway = connectGateway(
      { ...session, token: 'a'.repeat(64) },
      fetchFn,
      storage,
      () => undefined,
    );
    const { client } = recordingClient();
    await open(client);
    await clickToggle();
    await clickToggle();
    await expect(gateway.listBots()).resolves.toMatchObject([{ name: 'Dora' }]);
    expect(requests).toEqual(['http://gateway.test/v1/bots']);
    expect(container.textContent).not.toContain('Chrome took back access to the gateway');
  });

  it('sends the attached tab without its query string or fragment', async () => {
    fakeChrome({});
    const g = globalThis as unknown as {
      chrome: { tabs: { query: () => Promise<unknown[]> } };
    };
    g.chrome.tabs.query = () =>
      Promise.resolve([
        {
          id: 7,
          url: 'https://mail.example/inbox/42?token=secret&s=1#reply',
          title: 'Inbox',
          active: true,
        },
      ]);
    const { client, sent } = recordingClient();
    await open(client);
    await clickToggle();
    const field = container.querySelector('textarea')!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
      setValue.set!.call(field, 'Summarise');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(readPageMessage(sent[0] ?? '')).toMatchObject({
      address: 'https://mail.example/inbox/42',
    });
    expect(sent[0]).not.toContain('secret');
    expect(sent[0]).not.toContain('#reply');
  });

  it('sends a right-click page once with two side panels open', async () => {
    const chrome = fakeChrome({});
    const { client, sent } = recordingClient();
    await open(client);
    const other = document.createElement('div');
    document.body.append(other);
    const otherRoot = createRoot(other);
    const storage = memoryStorage();
    await storage.set({ lendTabs: false });
    await act(async () => {
      otherRoot.render(
        createElement(ChatScreen, { client, session, storage, onForget: () => Promise.resolve() }),
      );
    });
    await act(async () => chrome.store(rightClickPage(new Date().toISOString())));
    expect(sent).toHaveLength(1);
    act(() => otherRoot.unmount());
    other.remove();
  });
});
