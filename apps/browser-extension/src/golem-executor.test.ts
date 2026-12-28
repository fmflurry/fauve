import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GolemTabCommand } from '@fauve/shared';
import { readGolemRunRequest, golemRunRequest } from './core/golem-messages';

type Injection = { target: { tabId: number }; func: (input: unknown) => unknown; args: unknown[] };

let tabs: Map<number, chrome.tabs.Tab>;
let injections: Injection[];
let created: chrome.tabs.CreateProperties[];
let updates: { id: number; props: chrome.tabs.UpdateProperties }[];
let groups: { tabIds: number[]; groupId?: number }[];
let groupTitles: { groupId: number; title?: string; color?: string }[];
let removed: number[];
let executor: typeof import('./golem-executor');

const owner = { id: 3, url: 'https://mail.example/inbox', title: 'Inbox' };

function tab(id: number, url: string, active = false): chrome.tabs.Tab {
  return { id, url, title: url, active, status: 'complete', windowId: 1 } as chrome.tabs.Tab;
}

beforeEach(async () => {
  document.body.innerHTML = '<p>Page</p><input id="email">';
  tabs = new Map([[owner.id, tab(owner.id, owner.url, true)]]);
  injections = [];
  created = [];
  updates = [];
  groups = [];
  groupTitles = [];
  removed = [];
  let nextTab = 10;
  let nextGroup = 100;
  const session = new Map<string, unknown>();
  vi.stubGlobal('chrome', {
    storage: {
      session: {
        get: async (key: string) => (session.has(key) ? { [key]: session.get(key) } : {}),
        set: async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) {
            session.set(key, structuredClone(value));
          }
        },
      },
    },
    windows: {
      getLastFocused: async () => ({ id: 1 }),
      create: async () => ({ id: 2, tabs: [] }),
    },
    tabs: {
      get: async (id: number) => {
        const found = tabs.get(id);
        if (found === undefined) {
          throw new Error('No tab');
        }
        return found;
      },
      create: async (props: chrome.tabs.CreateProperties) => {
        created.push(props);
        const id = nextTab++;
        tabs.set(id, tab(id, props.url ?? 'about:blank', props.active === true));
        return tabs.get(id);
      },
      update: async (id: number, props: chrome.tabs.UpdateProperties) => {
        updates.push({ id, props });
        const found = tabs.get(id);
        if (found !== undefined && props.url !== undefined) {
          tabs.set(id, { ...found, url: props.url });
        }
        return tabs.get(id);
      },
      remove: async (id: number) => {
        removed.push(id);
        tabs.delete(id);
      },
      group: async (options: { tabIds: number[]; groupId?: number }) => {
        groups.push(options);
        return options.groupId ?? nextGroup++;
      },
    },
    tabGroups: {
      update: async (groupId: number, props: { title?: string; color?: string }) => {
        groupTitles.push({ groupId, ...props });
      },
    },
    scripting: {
      executeScript: async (injection: Injection) => {
        injections.push(injection);
        const source = (0, eval)(`(${injection.func.toString()})`) as (input: unknown) => unknown;
        return [{ result: await source(structuredClone(injection.args[0])) }];
      },
    },
  });
  vi.resetModules();
  executor = await import('./golem-executor');
});

const run = (botId: string, command: GolemTabCommand, botName = 'Scout') =>
  executor.runGolemCommand({ botId, botName, command });

describe('golem tabs in the host Chrome (ADR 0242)', () => {
  it('opens a background tab, muted, in a group named after the golem', async () => {
    const answer = await run('bot-a', { kind: 'open', url: 'https://shop.example/' });
    expect(answer).toMatchObject({ ok: true, page: { text: expect.stringContaining('Page') } });
    expect(created).toEqual([{ url: 'https://shop.example/', active: false, windowId: 1 }]);
    expect(updates).toContainEqual({ id: 10, props: { muted: true } });
    expect(groups).toEqual([{ tabIds: [10] }]);
    expect(groupTitles).toEqual([{ groupId: 100, title: 'Scout', color: 'purple' }]);
    expect(injections.every((injection) => injection.target.tabId === 10)).toBe(true);
    expect(updates.every((update) => update.id !== owner.id)).toBe(true);
  });

  it('reuses the golem’s tab, and gives another golem a tab of its own', async () => {
    await run('bot-a', { kind: 'open', url: 'https://shop.example/' });
    await run('bot-a', { kind: 'open', url: 'https://shop.example/cart' });
    await run('bot-b', { kind: 'open', url: 'https://news.example/' }, 'Reader');
    expect(created).toHaveLength(2);
    expect(updates).toContainEqual({ id: 10, props: { url: 'https://shop.example/cart' } });
    expect(groupTitles.map((group) => group.title)).toEqual(['Scout', 'Reader']);
  });

  it('types key by key into the golem’s own tab and echoes nothing typed', async () => {
    await run('bot-a', { kind: 'open', url: 'https://shop.example/login' });
    const keys: string[] = [];
    document.querySelector('#email')?.addEventListener('keydown', (event) => {
      keys.push((event as KeyboardEvent).key);
    });
    const answer = await run('bot-a', {
      kind: 'type',
      selector: '#email',
      text: 'pw',
      host: 'shop.example',
      secret: true,
    });
    expect(answer).toEqual({
      ok: true,
      page: { url: 'https://shop.example/login', title: 'https://shop.example/login', text: '' },
    });
    expect(keys).toEqual(['p', 'w']);
    expect(document.querySelector<HTMLInputElement>('#email')?.value).toBe('pw');
  });

  it('refuses a step on another host, and says when the owner closed the golem’s tab', async () => {
    await run('bot-a', { kind: 'open', url: 'https://shop.example/' });
    expect(
      await run('bot-a', { kind: 'click', selector: 'p', host: 'evil.example' }),
    ).toMatchObject({ ok: false, code: 'moved' });
    tabs.delete(10);
    expect(await run('bot-a', { kind: 'read', settled: false })).toMatchObject({
      ok: false,
      code: 'gone',
    });
    expect(await run('bot-c', { kind: 'read', settled: false })).toMatchObject({
      ok: false,
      code: 'gone',
    });
    expect(injections.some((injection) => injection.target.tabId === owner.id)).toBe(false);
  });

  it('opens a new tab in the golem’s group after the owner closed its tab', async () => {
    await run('bot-a', { kind: 'open', url: 'https://shop.example/' });
    tabs.delete(10);
    await run('bot-a', { kind: 'open', url: 'https://shop.example/again' });
    expect(groups).toEqual([{ tabIds: [10] }, { tabIds: [11], groupId: 100 }]);
  });

  it('closes the golem’s tab, only that one, when the golem goes', async () => {
    await run('bot-a', { kind: 'open', url: 'https://shop.example/' });
    await run('bot-a', { kind: 'close' });
    expect(removed).toEqual([10]);
    expect(tabs.has(owner.id)).toBe(true);
  });

  it('paces long texts faster so typing stays bounded', () => {
    expect(executor.keyDelay(20)).toEqual([40, 140]);
    const [, high] = executor.keyDelay(10_000);
    expect(high * 10_000).toBeLessThanOrEqual(60_000);
  });
});

describe('golem run messages', () => {
  it('carries a valid command and refuses anything else', () => {
    const request = golemRunRequest({
      type: 'golem.command',
      id: '00000000-0000-4000-8000-000000000001',
      botId: 'bot-a',
      botName: 'Scout',
      command: { kind: 'read', settled: true },
    });
    expect(readGolemRunRequest(request)).toEqual({
      botId: 'bot-a',
      botName: 'Scout',
      command: { kind: 'read', settled: true },
    });
    expect(readGolemRunRequest({ ...request, command: { kind: 'read' } })).toBeNull();
    expect(readGolemRunRequest({ ...request, botId: '' })).toBeNull();
    expect(readGolemRunRequest({ kind: 'fauve-tab-run' })).toBeNull();
  });
});
