import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabChangedError } from './core/tab-approvals';
import { tabHoldMs } from './core/tab-messages';

type Listener = (source: { tabId?: number }) => void;

type Fake = {
  tabs: Map<number, chrome.tabs.Tab>;
  methods: string[];
  attaches: number;
  detaches: number;
  detach: () => void;
};

let fake: Fake;
let executor: typeof import('./tab-executor');

function tab(id: number, url: string, active = true): chrome.tabs.Tab {
  return { id, url, title: url, active, status: 'complete' } as chrome.tabs.Tab;
}

beforeEach(async () => {
  const detachListeners: Listener[] = [];
  const tabs = new Map<number, chrome.tabs.Tab>([[3, tab(3, 'https://shop.example/cart')]]);
  const state: Fake = {
    tabs,
    methods: [],
    attaches: 0,
    detaches: 0,
    detach: () => {
      for (const listener of detachListeners) {
        listener({ tabId: 3 });
      }
    },
  };
  fake = state;
  vi.stubGlobal('chrome', {
    debugger: {
      onDetach: { addListener: (listener: Listener) => detachListeners.push(listener) },
      attach: async () => {
        state.attaches += 1;
      },
      detach: async () => {
        state.detaches += 1;
      },
      sendCommand: async (_target: unknown, method: string, params?: { expression?: string }) => {
        state.methods.push(method);
        if (method === 'Page.getFrameTree') {
          return { frameTree: { frame: { id: 'main' } } };
        }
        if (method === 'Page.createIsolatedWorld') {
          Reflect.deleteProperty(globalThis, '__fauveRefs');
          return { executionContextId: state.methods.length };
        }
        if (method === 'Runtime.evaluate') {
          const value: unknown = await (0, eval)(params?.expression ?? 'null');
          return { result: { value } };
        }
        return {};
      },
    },
    tabs: {
      get: async (id: number) => {
        const found = tabs.get(id);
        if (found === undefined) {
          throw new Error('No tab');
        }
        return found;
      },
      query: async () => [...tabs.values()].filter((entry) => entry.active),
      onRemoved: { addListener: () => undefined },
    },
  });
  vi.resetModules();
  executor = await import('./tab-executor');
  executor.installTabExecutor();
  document.body.innerHTML = '<input placeholder="Search"><button>Pay now</button>';
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  Reflect.deleteProperty(globalThis, '__fauveRefs');
});

describe('the tab the card showed', () => {
  it('runs when the tab still shows the origin of the card', async () => {
    const answer = await executor.runTabCommand({
      command: { kind: 'snapshot', tabId: '3' },
      origin: 'https://shop.example',
    });
    expect(answer).toMatchObject({ ok: true, result: { tab: { id: '3' } } });
    expect(fake.attaches).toBe(1);
  });

  it('refuses, and touches nothing, when the tab went to another site after the card', async () => {
    fake.tabs.set(3, tab(3, 'https://bank.example/transfer'));
    const answer = await executor.runTabCommand({
      command: { kind: 'click', target: { ref: 'e2' }, tabId: '3' },
      origin: 'https://shop.example',
    });
    expect(answer).toEqual({ ok: false, code: 'denied', error: tabChangedError });
    expect(fake.attaches).toBe(0);
    expect(fake.methods).toEqual([]);
  });

  it('refuses a command with no frozen tab or no origin, never the active tab instead', async () => {
    for (const order of [
      { command: { kind: 'snapshot' as const }, origin: 'https://shop.example' },
      { command: { kind: 'snapshot' as const, tabId: '3' }, origin: null },
    ]) {
      expect(await executor.runTabCommand(order)).toMatchObject({ ok: false, code: 'denied' });
    }
    expect(fake.attaches).toBe(0);
  });
});

describe('what an allowed command still meets', () => {
  it('refuses a tab that is not an http or https page, with no debugger', async () => {
    for (const url of ['chrome://settings/', 'chrome-extension://abc/panel.html']) {
      fake.tabs.set(3, tab(3, url));
      const answer = await executor.runTabCommand({
        command: { kind: 'snapshot', tabId: '3' },
        origin: 'https://shop.example',
      });
      expect(answer).toMatchObject({ ok: false, code: 'failed' });
    }
    expect(fake.attaches).toBe(0);
  });

  it('notes for the activity log whether text went into a password field', async () => {
    document.body.innerHTML =
      '<input aria-label="Email"><input type="password" aria-label="Password" value="saved">';
    const order = (label: string) => ({
      command: {
        kind: 'type' as const,
        target: { text: label },
        text: 'x',
        submit: false,
        tabId: '3',
      },
      origin: 'https://shop.example',
    });
    const email = await executor.runTabOrder(order('Email'));
    expect(email).toMatchObject({ answer: { ok: true }, secretField: false });
    const password = await executor.runTabOrder(order('Password'));
    expect(password).toMatchObject({ answer: { ok: true }, secretField: true });
    expect(password.answer).not.toHaveProperty('secretField');
    expect(JSON.stringify(password.answer)).not.toContain('saved');
    fake.tabs.set(3, tab(3, 'https://bank.example/'));
    expect(await executor.runTabOrder(order('Email'))).toMatchObject({
      answer: { ok: false, code: 'denied', error: tabChangedError },
      secretField: null,
    });
  });
});

describe('snapshot refs', () => {
  const order = {
    command: { kind: 'snapshot' as const, tabId: '3' },
    origin: 'https://shop.example',
  };
  const locate = async () => {
    const { pageLocate, interactiveSelector } = await import('./core/tab-page');
    return pageLocate({ target: { ref: 'e2' }, focus: false, interactive: interactiveSelector });
  };

  it('still resolve after the debugger detached and attached again', async () => {
    expect(await executor.runTabCommand(order)).toMatchObject({ ok: true });
    fake.detach();
    const answer = await executor.runTabCommand({
      command: { kind: 'type', target: { ref: 'e2' }, text: 'x', submit: false, tabId: '3' },
      origin: 'https://shop.example',
    });
    expect(fake.attaches).toBe(2);
    expect(fake.methods.filter((method) => method === 'Page.createIsolatedWorld')).toHaveLength(2);
    expect(answer).toMatchObject({
      ok: true,
      result: { text: expect.stringContaining('Pay now') },
    });
    expect(await locate()).toMatchObject({ found: true, label: 'button "Pay now"' });
  });

  it('keep their debugger session while a card waits in the panel', async () => {
    vi.useFakeTimers({ now: 0 });
    expect(await executor.runTabCommand(order)).toMatchObject({ ok: true });
    await vi.advanceTimersByTimeAsync(20_001);
    expect(fake.detaches).toBe(1);

    expect(await executor.runTabCommand(order)).toMatchObject({ ok: true });
    executor.holdTabs(Date.now());
    for (let second = 0; second < 100; second += 5) {
      await vi.advanceTimersByTimeAsync(5_000);
      executor.holdTabs(Date.now());
    }
    expect(fake.detaches).toBe(1);
    await vi.advanceTimersByTimeAsync(tabHoldMs + 20_001);
    expect(fake.detaches).toBe(2);
  });
});
