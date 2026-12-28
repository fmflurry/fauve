import { golemTabLimits, type GolemPage, type GolemTabAnswer } from '@fauve/shared';
import type { GolemRunOrder } from './core/golem-messages';
import {
  golemPageAct,
  golemPageMute,
  golemPageQuiet,
  golemPageRead,
  type GolemAction,
  type GolemActed,
} from './core/golem-page';

const golemTabsKey = 'golemTabs';
const loadWaitMs = 15_000;
const findWaitMs = 5_000;
const settleQuietMs = 500;
const settleCapMs = 5_000;

type Owned = { readonly tabId: number; readonly groupId: number | null };
type Owners = Record<string, Owned>;

class StepError extends Error {
  constructor(
    readonly code: 'moved' | 'gone' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

async function readOwners(): Promise<Owners> {
  const items = await chrome.storage.session.get(golemTabsKey).catch(() => ({}));
  const value: unknown = Reflect.get(items, golemTabsKey);
  return typeof value === 'object' && value !== null ? (value as Owners) : {};
}

async function writeOwners(owners: Owners): Promise<void> {
  await chrome.storage.session.set({ [golemTabsKey]: owners });
}

async function liveTab(tabId: number): Promise<chrome.tabs.Tab | null> {
  return chrome.tabs.get(tabId).catch(() => null);
}

async function ownedTab(botId: string): Promise<chrome.tabs.Tab & { id: number }> {
  const owned = (await readOwners())[botId];
  const tab = owned === undefined ? null : await liveTab(owned.tabId);
  if (tab === null || tab.id === undefined) {
    throw new StepError('gone', 'The golem has no tab open in this Chrome.');
  }
  return tab as chrome.tabs.Tab & { id: number };
}

async function openTab(botId: string, botName: string, url: string, previous: Owned | undefined) {
  const window = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  let tab: chrome.tabs.Tab | undefined;
  if (window?.id === undefined) {
    const created = await chrome.windows.create({ url, focused: false });
    tab = created?.tabs?.[0];
  } else {
    tab = await chrome.tabs.create({ url, active: false, windowId: window.id });
  }
  if (tab?.id === undefined) {
    throw new StepError('failed', 'Chrome did not open a tab for the golem.');
  }
  await chrome.tabs.update(tab.id, { muted: true }).catch(() => undefined);
  let groupId: number | null = null;
  if (typeof chrome.tabs.group === 'function') {
    const kept = previous?.groupId ?? null;
    groupId = await chrome.tabs
      .group(kept === null ? { tabIds: [tab.id] } : { tabIds: [tab.id], groupId: kept })
      .catch(() => chrome.tabs.group({ tabIds: [tab.id as number] }).catch(() => null));
    if (groupId !== null && chrome.tabGroups !== undefined) {
      await chrome.tabGroups
        .update(groupId, { title: botName.slice(0, 40) || 'Golem', color: 'purple' })
        .catch(() => undefined);
    }
  }
  const owners = await readOwners();
  await writeOwners({ ...owners, [botId]: { tabId: tab.id, groupId } });
  return tab.id;
}

async function waitForLoad(tabId: number): Promise<chrome.tabs.Tab> {
  const deadline = Date.now() + loadWaitMs;
  await sleep(250);
  for (;;) {
    const tab = await liveTab(tabId);
    if (tab === null) {
      throw new StepError('gone', 'The golem’s tab closed.');
    }
    if (tab.status !== 'loading' || Date.now() > deadline) {
      return tab;
    }
    await sleep(200);
  }
}

async function inPage<I, O>(tabId: number, func: (input: I) => O, input: I, waitMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new StepError(
            'failed',
            'The page did not answer in time. The step may have happened: read the page before you try again.',
          ),
        ),
      waitMs,
    );
  });
  try {
    const answers = await Promise.race([
      chrome.scripting.executeScript({
        target: { tabId },
        func: func as (input: unknown) => unknown,
        args: [input],
      }),
      silent,
    ]);
    const first = (Array.isArray(answers) ? answers[0] : undefined) as
      { result?: unknown } | undefined;
    if (typeof first?.result !== 'object' || first.result === null) {
      throw new StepError('failed', 'The page did not answer.');
    }
    return first.result as Awaited<O>;
  } catch (error) {
    if (error instanceof StepError) {
      throw error;
    }
    throw new StepError(
      'failed',
      `Chrome could not run the step on this page: ${errorText(error)}`,
    );
  } finally {
    clearTimeout(timer);
  }
}

function keptHost(tab: chrome.tabs.Tab, host: string): void {
  if (URL.parse(tab.url ?? '')?.host !== host) {
    throw new StepError('moved', 'The golem’s tab moved to another site.');
  }
}

async function read(tabId: number, settled: boolean): Promise<GolemPage> {
  await waitForLoad(tabId);
  await inPage(tabId, golemPageMute, null, 5_000).catch(() => undefined);
  if (settled) {
    await inPage(
      tabId,
      golemPageQuiet,
      { quietMs: settleQuietMs, capMs: settleCapMs },
      settleCapMs + 2_000,
    ).catch(() => undefined);
  }
  const page = await inPage(tabId, golemPageRead, golemTabLimits.pageText, 10_000);
  return {
    url: page.url.slice(0, golemTabLimits.url),
    title: page.title.slice(0, golemTabLimits.title),
    text: page.text.slice(0, golemTabLimits.pageText),
  };
}

export function keyDelay(length: number): readonly [number, number] {
  if (length <= 80) {
    return [40, 140];
  }
  const each = Math.max(4, Math.floor(6_000 / length));
  return [Math.max(2, Math.floor(each / 2)), Math.ceil(each * 1.5)];
}

async function act(
  tabId: number,
  action: GolemAction,
  waitMs: number,
): Promise<GolemActed & { done: true }> {
  const acted = await inPage<GolemAction, Promise<GolemActed>>(tabId, golemPageAct, action, waitMs);
  if (!acted.done) {
    throw new StepError('failed', acted.reason);
  }
  return acted;
}

export async function runGolemCommand(order: GolemRunOrder): Promise<GolemTabAnswer> {
  try {
    return { ok: true, page: await run(order) };
  } catch (error) {
    if (error instanceof StepError) {
      return { ok: false, code: error.code, error: error.message.slice(0, golemTabLimits.error) };
    }
    return { ok: false, code: 'failed', error: errorText(error).slice(0, golemTabLimits.error) };
  }
}

async function run({ botId, botName, command }: GolemRunOrder): Promise<GolemPage> {
  switch (command.kind) {
    case 'open': {
      const owners = await readOwners();
      const owned = owners[botId];
      const existing = owned === undefined ? null : await liveTab(owned.tabId);
      let tabId: number;
      if (existing?.id !== undefined) {
        tabId = existing.id;
        await chrome.tabs.update(tabId, { url: command.url });
      } else {
        tabId = await openTab(botId, botName, command.url, owned);
      }
      return read(tabId, false);
    }
    case 'read':
      return read((await ownedTab(botId)).id, command.settled);
    case 'click': {
      const tab = await ownedTab(botId);
      keptHost(tab, command.host);
      await act(
        tab.id,
        { kind: 'click', selector: command.selector, waitMs: findWaitMs },
        findWaitMs + 5_000,
      );
      const after = await waitForLoad(tab.id);
      return {
        url: after.url ?? '',
        title: (after.title ?? '').slice(0, golemTabLimits.title),
        text: '',
      };
    }
    case 'type': {
      const tab = await ownedTab(botId);
      keptHost(tab, command.host);
      const delay = keyDelay(command.text.length);
      const budget = findWaitMs + command.text.length * delay[1] + 10_000;
      await act(
        tab.id,
        { kind: 'type', selector: command.selector, text: command.text, waitMs: findWaitMs, delay },
        budget,
      );
      const after = await liveTab(tab.id);
      return {
        url: after?.url ?? '',
        title: (after?.title ?? '').slice(0, golemTabLimits.title),
        text: '',
      };
    }
    case 'close': {
      const owners = await readOwners();
      const owned = owners[botId];
      if (owned !== undefined) {
        await chrome.tabs.remove(owned.tabId).catch(() => undefined);
        const { [botId]: _gone, ...rest } = owners;
        await writeOwners(rest);
      }
      return { url: '', title: '', text: '' };
    }
  }
}
