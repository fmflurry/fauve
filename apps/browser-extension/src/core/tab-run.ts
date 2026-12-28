import { tabLimits, type ClientTab, type TabCommand, type TabResult } from '@fauve/shared';
import { tabChangedError, webOrigin } from './tab-approvals';
import type { TabRunOrder, TabRunReply } from './tab-messages';

const loadWaitMs = 15_000;

export class CommandError extends Error {
  constructor(
    readonly code: 'denied' | 'not-found' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

export type WebTab = chrome.tabs.Tab & { id: number };

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const isWebUrl = (url: string | undefined): url is string =>
  url !== undefined && /^https?:\/\//i.test(url);

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clientTab(tab: chrome.tabs.Tab): ClientTab | null {
  if (tab.id === undefined) {
    return null;
  }
  return {
    id: String(tab.id),
    url: (tab.url ?? '').slice(0, tabLimits.url),
    title: (tab.title ?? '').slice(0, tabLimits.title),
    active: tab.active,
  };
}

export function result(
  text: string,
  tab: chrome.tabs.Tab | null,
  image: string | null = null,
): TabResult {
  return {
    text: text.slice(0, tabLimits.resultText),
    image,
    tab: tab === null ? null : clientTab(tab),
  };
}

export async function waitForLoad(tabId: number): Promise<chrome.tabs.Tab> {
  const deadline = Date.now() + loadWaitMs;
  await sleep(250);
  for (;;) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab === null) {
      throw new CommandError('not-found', 'The tab closed.');
    }
    if (tab.status !== 'loading' || Date.now() > deadline) {
      return tab;
    }
    await sleep(200);
  }
}

export async function targetTab(tabId: string | undefined, origin: string | null): Promise<WebTab> {
  if (tabId === undefined || origin === null) {
    throw new CommandError('denied', 'The command named no web page, so nothing ran.');
  }
  const tab = await chrome.tabs.get(Number(tabId)).catch(() => null);
  if (tab === null || tab.id === undefined) {
    throw new CommandError('not-found', `Tab ${tabId} is closed.`);
  }
  if (!isWebUrl(tab.url)) {
    throw new CommandError('failed', 'Agents can use only web pages (http and https).');
  }
  if (webOrigin(tab.url) !== origin) {
    throw new CommandError('denied', tabChangedError);
  }
  return tab as WebTab;
}

export type RunNote = { secretField: boolean | null };

export type RunOnTab = (
  command: Exclude<TabCommand, { kind: 'open' }>,
  origin: string | null,
  note: RunNote,
) => Promise<TabResult>;

export async function runTabOrderWith(
  { command, origin }: TabRunOrder,
  runOnTab: RunOnTab,
  browserName: 'Chrome' | 'Firefox',
): Promise<TabRunReply> {
  const note: RunNote = { secretField: null };
  try {
    if (command.kind === 'open') {
      const created = await chrome.tabs.create({ url: command.url, active: true });
      if (created.id === undefined) {
        throw new CommandError('failed', `${browserName} did not open the tab.`);
      }
      const tab = await waitForLoad(created.id);
      return {
        answer: { ok: true, result: result(`Opened ${tab.url ?? command.url} in a new tab.`, tab) },
        secretField: null,
      };
    }
    return {
      answer: { ok: true, result: await runOnTab(command, origin, note) },
      secretField: note.secretField,
    };
  } catch (error) {
    return {
      answer: {
        ok: false,
        code: error instanceof CommandError ? error.code : 'failed',
        error: errorText(error).slice(0, tabLimits.error),
      },
      secretField: note.secretField,
    };
  }
}
