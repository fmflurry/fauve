import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabChangedError } from './core/tab-approvals';

type Injection = { target: { tabId: number }; func: (input: unknown) => unknown; args: unknown[] };

type Fake = {
  tabs: Map<number, chrome.tabs.Tab>;
  injections: Injection[];
  captures: { windowId: number; options: Record<string, unknown> }[];
  capture: (options: Record<string, unknown>) => string;
  inject: (injection: Injection) => Promise<unknown>;
  updates: { id: number; props: chrome.tabs.UpdateProperties }[];
  removed: number[];
};

let fake: Fake;
let executor: typeof import('./tab-executor-firefox');

function tab(id: number, url: string, active = true): chrome.tabs.Tab {
  return { id, url, title: url, active, status: 'complete', windowId: 1 } as chrome.tabs.Tab;
}

const origin = 'https://shop.example';

async function runInPage(injection: Injection): Promise<unknown> {
  const source = (0, eval)(`(${injection.func.toString()})`) as (input: unknown) => unknown;
  return [{ result: await source(structuredClone(injection.args[0])) }];
}

beforeEach(async () => {
  const tabs = new Map<number, chrome.tabs.Tab>([[3, tab(3, 'https://shop.example/cart')]]);
  const state: Fake = {
    tabs,
    injections: [],
    captures: [],
    capture: () => 'data:image/jpeg;base64,AAAA',
    inject: runInPage,
    updates: [],
    removed: [],
  };
  fake = state;
  vi.stubGlobal('chrome', {
    scripting: {
      executeScript: async (injection: Injection) => {
        state.injections.push(injection);
        return state.inject(injection);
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
      update: async (id: number, props: chrome.tabs.UpdateProperties) => {
        state.updates.push({ id, props });
        const found = tabs.get(id);
        if (found !== undefined && props.active === true) {
          tabs.set(id, { ...found, active: true });
        }
        return tabs.get(id);
      },
      remove: async (id: number) => {
        state.removed.push(id);
        tabs.delete(id);
      },
      create: async ({ url }: { url: string }) => {
        tabs.set(9, tab(9, url));
        return tabs.get(9);
      },
      captureVisibleTab: async (windowId: number, options: Record<string, unknown>) => {
        state.captures.push({ windowId, options });
        return state.capture(options);
      },
    },
  });
  vi.stubGlobal('browser', undefined);
  vi.resetModules();
  executor = await import('./tab-executor-firefox');
  executor.installTabExecutor();
  document.body.innerHTML =
    '<form><input aria-label="Search" name="q"><button type="submit">Pay now</button></form>';
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  Reflect.deleteProperty(globalThis, '__fauveRefs');
  Reflect.deleteProperty(document, 'elementFromPoint');
});

function pointAt(element: Element | null): void {
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => element,
  });
}

describe('the same guards as fauve-tab on Chrome', () => {
  it('reads a page through scripting, with no debugger in the browser', async () => {
    const answer = await executor.runTabCommand({
      command: { kind: 'snapshot', tabId: '3' },
      origin,
    });
    expect(answer).toMatchObject({
      ok: true,
      result: { tab: { id: '3' }, text: expect.stringContaining('[e2] button "Pay now"') },
    });
    expect(fake.injections).toHaveLength(1);
    expect(fake.injections[0]?.target).toEqual({ tabId: 3 });
    expect(Reflect.get(chrome, 'debugger')).toBeUndefined();
  });

  it('refuses, and injects nothing, when the tab went to another site', async () => {
    fake.tabs.set(3, tab(3, 'https://bank.example/transfer'));
    const answer = await executor.runTabCommand({
      command: { kind: 'click', target: { ref: 'e2' }, tabId: '3' },
      origin,
    });
    expect(answer).toEqual({ ok: false, code: 'denied', error: tabChangedError });
    expect(fake.injections).toEqual([]);
  });

  it('refuses a command with no frozen tab or no origin, never the active tab instead', async () => {
    for (const order of [
      { command: { kind: 'snapshot' as const }, origin },
      { command: { kind: 'snapshot' as const, tabId: '3' }, origin: null },
    ]) {
      expect(await executor.runTabCommand(order)).toMatchObject({ ok: false, code: 'denied' });
    }
    expect(fake.injections).toEqual([]);
  });

  it("refuses Firefox's own pages and the pages it keeps from add-ons", async () => {
    for (const url of ['about:config', 'moz-extension://abc/sidepanel.html', 'file:///etc/hosts']) {
      fake.tabs.set(3, tab(3, url));
      expect(
        await executor.runTabCommand({ command: { kind: 'snapshot', tabId: '3' }, origin }),
      ).toEqual({
        ok: false,
        code: 'failed',
        error: 'Agents can use only web pages (http and https).',
      });
    }
    fake.tabs.set(3, tab(3, 'https://addons.mozilla.org/en-US/firefox/'));
    expect(
      await executor.runTabCommand({
        command: { kind: 'snapshot', tabId: '3' },
        origin: 'https://addons.mozilla.org',
      }),
    ).toEqual({ ok: false, code: 'failed', error: 'Firefox does not let add-ons use this page.' });
    expect(fake.injections).toEqual([]);
    expect(executor.isRestrictedHost('https://accounts.firefox.com/')).toBe(true);
    expect(executor.isRestrictedHost('https://mozilla.org/')).toBe(false);
  });

  it('says how to give access when Firefox has no host permission for the page', async () => {
    fake.inject = async () => {
      throw new Error('Missing host permission for the tab');
    };
    const answer = await executor.runTabCommand({
      command: { kind: 'snapshot', tabId: '3' },
      origin,
    });
    expect(answer).toMatchObject({
      ok: false,
      code: 'failed',
      error: expect.stringContaining('Firefox has not given Fauve access to this site'),
    });
  });

  it('reports a page script that threw', async () => {
    fake.inject = async () => [{ error: new Error('boom') }];
    expect(
      await executor.runTabCommand({ command: { kind: 'snapshot', tabId: '3' }, origin }),
    ).toEqual({ ok: false, code: 'failed', error: 'The page script failed. boom' });
  });
});

describe('acting on the page', () => {
  it('clicks the located element, and its own behaviour runs', async () => {
    const button = document.querySelector('button');
    const form = document.querySelector('form');
    const submitted = vi.fn((event: Event) => event.preventDefault());
    form?.addEventListener('submit', submitted);
    const seen: string[] = [];
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      button?.addEventListener(type, () => seen.push(type));
    }
    pointAt(button);
    const answer = await executor.runTabCommand({
      command: { kind: 'click', target: { text: 'Pay now' }, tabId: '3' },
      origin,
    });
    expect(answer).toMatchObject({ ok: true, result: { text: 'Clicked button "Pay now".' } });
    expect(seen).toEqual(['pointerdown', 'mousedown', 'mouseup', 'click']);
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it('says so when nothing is at the point', async () => {
    pointAt(null);
    expect(
      await executor.runTabCommand({
        command: { kind: 'click', target: { text: 'Pay now' }, tabId: '3' },
        origin,
      }),
    ).toMatchObject({ ok: false, code: 'failed', error: expect.stringContaining('Nothing is at') });
  });

  it('types over the field, tells the page, and submits its form on Enter', async () => {
    const input = document.querySelector('input') as HTMLInputElement;
    input.value = 'old';
    const typed: string[] = [];
    input.addEventListener('input', () => typed.push(input.value));
    const submitted = vi.fn((event: Event) => event.preventDefault());
    document.querySelector('form')?.addEventListener('submit', submitted);
    const reply = await executor.runTabOrder({
      command: {
        kind: 'type',
        target: { text: 'Search' },
        text: 'golem boots',
        submit: true,
        tabId: '3',
      },
      origin,
    });
    expect(reply).toMatchObject({
      answer: {
        ok: true,
        result: { text: 'Typed 11 characters into input "Search" and pressed Enter.' },
      },
      secretField: false,
    });
    expect(input.value).toBe('golem boots');
    expect(typed).toEqual(['golem boots']);
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it('clears the field for empty text, and notes a password field for the activity log', async () => {
    document.body.innerHTML =
      '<input aria-label="Email" value="a@b.c"><input type="password" aria-label="Password" value="saved">';
    const order = (label: string, text: string) => ({
      command: { kind: 'type' as const, target: { text: label }, text, submit: false, tabId: '3' },
      origin,
    });
    expect(await executor.runTabOrder(order('Email', ''))).toMatchObject({
      answer: { ok: true },
      secretField: false,
    });
    expect((document.querySelector('[aria-label=Email]') as HTMLInputElement).value).toBe('');
    const password = await executor.runTabOrder(order('Password', 'x'));
    expect(password).toMatchObject({ answer: { ok: true }, secretField: true });
    expect(password.answer).not.toHaveProperty('secretField');
    expect(JSON.stringify(password.answer)).not.toContain('saved');
    fake.tabs.set(3, tab(3, 'https://bank.example/'));
    expect(await executor.runTabOrder(order('Email', 'x'))).toMatchObject({
      answer: { ok: false, code: 'denied', error: tabChangedError },
      secretField: null,
    });
  });

  it('types into a ref of the last snapshot', async () => {
    expect(
      await executor.runTabCommand({ command: { kind: 'snapshot', tabId: '3' }, origin }),
    ).toMatchObject({ ok: true });
    const answer = await executor.runTabCommand({
      command: { kind: 'type', target: { ref: 'e1' }, text: 'x', submit: false, tabId: '3' },
      origin,
    });
    expect(answer).toMatchObject({ ok: true });
    expect(document.querySelector('input')?.value).toBe('x');
  });

  it('presses keys: Tab moves the focus, a letter types, an unknown key is refused', async () => {
    const input = document.querySelector('input') as HTMLInputElement;
    input.focus();
    const keys: string[] = [];
    document.addEventListener('keydown', (event) => keys.push(event.key));
    expect(
      await executor.runTabCommand({ command: { kind: 'press', key: 'z', tabId: '3' }, origin }),
    ).toMatchObject({ ok: true, result: { text: 'Pressed z.' } });
    expect(input.value).toBe('z');
    await executor.runTabCommand({ command: { kind: 'press', key: 'Tab', tabId: '3' }, origin });
    expect(document.activeElement).toBe(document.querySelector('button'));
    expect(keys).toEqual(['z', 'Tab']);
    expect(
      await executor.runTabCommand({
        command: { kind: 'press', key: 'Hyper+q', tabId: '3' },
        origin,
      }),
    ).toEqual({ ok: false, code: 'failed', error: 'Unknown modifier: Hyper.' });
  });

  it('scrolls the page by the asked amount and says where it is', async () => {
    const scrollBy = vi.fn();
    vi.stubGlobal('scrollBy', scrollBy);
    pointAt(document.body);
    const answer = await executor.runTabCommand({
      command: { kind: 'scroll', dx: 0, dy: 600, tabId: '3' },
      origin,
    });
    expect(answer).toMatchObject({
      ok: true,
      result: { text: expect.stringMatching(/^Scrolled to/) },
    });
    expect(scrollBy).toHaveBeenCalledWith({ left: 0, top: 600, behavior: 'instant' });
  });

  it('waits until the page shows a text', async () => {
    setTimeout(() => document.body.append('Order placed'), 300);
    expect(
      await executor.runTabCommand({
        command: { kind: 'wait_for', text: 'order placed', tabId: '3' },
        origin,
      }),
    ).toMatchObject({ ok: true, result: { text: 'The page shows "order placed".' } });
  });
});

describe('screenshots', () => {
  it('shows the tab first, then captures it as a JPEG with captureVisibleTab', async () => {
    fake.tabs.set(3, tab(3, 'https://shop.example/cart', false));
    const answer = await executor.runTabCommand({
      command: { kind: 'screenshot', tabId: '3' },
      origin,
    });
    expect(answer).toMatchObject({
      ok: true,
      result: { image: 'AAAA', text: 'Screenshot of the visible page.' },
    });
    expect(fake.updates).toEqual([{ id: 3, props: { active: true } }]);
    expect(fake.captures).toEqual([{ windowId: 1, options: { format: 'jpeg', quality: 70 } }]);
  });

  it('asks Firefox for a smaller picture until it fits', async () => {
    const { tabLimits } = await import('@fauve/shared');
    fake.capture = (options) =>
      `data:image/jpeg;base64,${'A'.repeat(options['scale'] === 0.4 ? 8 : tabLimits.image + 1)}`;
    const answer = await executor.runTabCommand({
      command: { kind: 'screenshot', tabId: '3' },
      origin,
    });
    expect(answer).toMatchObject({
      ok: true,
      result: { text: 'Screenshot of the visible page, scaled to 40 %.' },
    });
    expect(fake.captures.map((capture) => capture.options)).toEqual([
      { format: 'jpeg', quality: 70 },
      { format: 'jpeg', quality: 50 },
      { format: 'jpeg', quality: 50, scale: 0.6 },
      { format: 'jpeg', quality: 40, scale: 0.4 },
    ]);
  });

  it('says how to give access when Firefox refuses the capture', async () => {
    fake.capture = () => {
      throw new Error('Missing activeTab permission');
    };
    expect(
      await executor.runTabCommand({ command: { kind: 'screenshot', tabId: '3' }, origin }),
    ).toMatchObject({ ok: false, code: 'failed', error: expect.stringContaining('access') });
  });
});

describe('tabs themselves', () => {
  it('opens, navigates and closes through the tabs API', async () => {
    expect(
      await executor.runTabCommand({
        command: { kind: 'open', url: 'https://new.example/' },
        origin: null,
      }),
    ).toMatchObject({ ok: true, result: { text: 'Opened https://new.example/ in a new tab.' } });
    await executor.runTabCommand({
      command: { kind: 'navigate', url: 'https://shop.example/pay', tabId: '3' },
      origin,
    });
    expect(fake.updates).toContainEqual({ id: 3, props: { url: 'https://shop.example/pay' } });
    expect(
      await executor.runTabCommand({ command: { kind: 'close_tab', tabId: '3' }, origin }),
    ).toMatchObject({ ok: true, result: { text: 'Closed the tab.', tab: null } });
    expect(fake.removed).toEqual([3]);
    expect(fake.injections).toEqual([]);
  });

  it('keeps nothing to hold while a card waits', () => {
    expect(() => executor.holdTabs(Date.now())).not.toThrow();
  });
});
