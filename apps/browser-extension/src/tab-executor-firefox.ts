import { tabLimits, type TabAnswer, type TabResult, type TabTarget } from '@fauve/shared';
import { firefoxAdapter, firefoxApi, type BrowserAdapter } from './core/browser-adapter';
import { keyEvent } from './core/tab-keys';
import type { TabRunOrder, TabRunReply } from './core/tab-messages';
import {
  interactiveSelector,
  pageHasText,
  pageLocate,
  pageSnapshot,
  pageViewport,
  snapshotText,
  type Located,
  type PageSnapshot,
} from './core/tab-page';
import { pageAct, type PageActed, type PageAction } from './core/tab-page-actions';
import {
  CommandError,
  errorText,
  result,
  runTabOrderWith,
  sleep,
  targetTab,
  waitForLoad,
  type RunOnTab,
  type WebTab,
} from './core/tab-run';

const scriptWaitMs = 20_000;

const restrictedHosts = new Set([
  'accounts-static.cdn.mozilla.net',
  'accounts.firefox.com',
  'addons.cdn.mozilla.net',
  'addons.mozilla.org',
  'api.accounts.firefox.com',
  'content.cdn.mozilla.net',
  'discovery.addons.mozilla.org',
  'install.mozilla.org',
  'oauth.accounts.firefox.com',
  'profile.accounts.firefox.com',
  'support.mozilla.org',
  'sync.services.mozilla.com',
]);

const accessHint =
  'Firefox has not given Fauve access to this site. Allow it from the Extensions button in the toolbar, or turn on "Attach current tab" in the panel, then try again.';

export function isRestrictedHost(url: string): boolean {
  try {
    return restrictedHosts.has(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

let browser: BrowserAdapter | null = null;

function adapter(): BrowserAdapter {
  browser ??= firefoxAdapter(firefoxApi());
  return browser;
}

export function holdTabs(_now = Date.now()): void {}

export function installTabExecutor(): void {}

function scriptable(tab: WebTab): void {
  if (isRestrictedHost(tab.url ?? '')) {
    throw new CommandError('failed', 'Firefox does not let add-ons use this page.');
  }
}

function scriptFailure(error: unknown): CommandError {
  const text = errorText(error);
  if (/permission|not allowed|cannot access/i.test(text)) {
    return new CommandError('failed', accessHint);
  }
  return new CommandError('failed', `The page script failed. ${text}`.trim());
}

async function inPage<I, O>(tab: WebTab, script: (input: I) => O, input: I): Promise<O> {
  scriptable(tab);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new CommandError(
            'failed',
            'The tab did not answer in time. The action may have happened: read the page before you try again.',
          ),
        ),
      scriptWaitMs,
    );
  });
  let answers: unknown;
  try {
    answers = await Promise.race([
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: script as (input: unknown) => unknown,
        args: [input],
      }),
      silent,
    ]);
  } catch (error) {
    throw error instanceof CommandError ? error : scriptFailure(error);
  } finally {
    clearTimeout(timer);
  }
  const first = (Array.isArray(answers) ? answers[0] : undefined) as
    { result?: unknown; error?: unknown } | undefined;
  if (first?.error !== undefined && first.error !== null) {
    throw scriptFailure(first.error);
  }
  const value = first?.result;
  if (typeof value !== 'object' || value === null) {
    throw new CommandError('failed', 'The page did not answer.');
  }
  return value as O;
}

async function locate(tab: WebTab, target: TabTarget, focus: boolean) {
  const found = await inPage<Parameters<typeof pageLocate>[0], Located>(tab, pageLocate, {
    target,
    focus,
    interactive: interactiveSelector,
  });
  if (!found.found) {
    throw new CommandError('failed', found.reason);
  }
  return found;
}

async function act(tab: WebTab, action: PageAction): Promise<string> {
  const acted = await inPage<PageAction, PageActed>(tab, pageAct, action);
  if (!acted.done) {
    throw new CommandError('failed', acted.reason);
  }
  return acted.label;
}

async function pressKey(tab: WebTab, name: string): Promise<void> {
  const key = keyEvent(name);
  if (typeof key === 'string') {
    throw new CommandError('failed', key);
  }
  await act(tab, { kind: 'key', key });
}

async function screenshot(tab: WebTab): Promise<TabResult> {
  if (!tab.active) {
    await chrome.tabs.update(tab.id, { active: true });
    await sleep(150);
  }
  for (const step of [
    { quality: 70, scale: 1 },
    { quality: 50, scale: 1 },
    { quality: 50, scale: 0.6 },
    { quality: 40, scale: 0.4 },
  ]) {
    let dataUrl: string;
    try {
      dataUrl = await adapter().captureVisibleTab(tab.windowId, {
        format: 'jpeg',
        quality: step.quality,
        scale: step.scale,
      });
    } catch (error) {
      throw /permission|not allowed/i.test(errorText(error))
        ? new CommandError('failed', accessHint)
        : new CommandError('failed', `Firefox could not capture the tab: ${errorText(error)}`);
    }
    const comma = dataUrl.indexOf(',');
    const data = comma >= 0 ? dataUrl.slice(comma + 1) : '';
    if (data.length > 0 && data.length <= tabLimits.image) {
      const scaled = step.scale === 1 ? '' : `, scaled to ${Math.round(step.scale * 100)} %`;
      return result(
        `Screenshot of the visible page${scaled}.`,
        await chrome.tabs.get(tab.id),
        data,
      );
    }
  }
  throw new CommandError('failed', 'The screenshot is too large.');
}

const runOnTab: RunOnTab = async (command, origin, note) => {
  const tab = await targetTab(command.tabId, origin);
  const id = tab.id;
  switch (command.kind) {
    case 'navigate':
      await chrome.tabs.update(id, { url: command.url });
      break;
    case 'back':
      await chrome.tabs.goBack(id);
      break;
    case 'forward':
      await chrome.tabs.goForward(id);
      break;
    case 'reload':
      await chrome.tabs.reload(id);
      break;
    case 'close_tab':
      await chrome.tabs.remove(id);
      return result('Closed the tab.', null);
    case 'snapshot': {
      const snapshot = await inPage<Parameters<typeof pageSnapshot>[0], PageSnapshot>(
        tab,
        pageSnapshot,
        {
          text: tabLimits.snapshotText,
          elements: tabLimits.snapshotElements,
          interactive: interactiveSelector,
        },
      );
      return result(snapshotText(snapshot, tabLimits.resultText - 600), await chrome.tabs.get(id));
    }
    case 'screenshot':
      return screenshot(tab);
    case 'click': {
      const found = await locate(tab, command.target, false);
      await act(tab, { kind: 'click', x: found.x, y: found.y });
      const after = await waitForLoad(id);
      const moved = after.url !== tab.url ? ` The tab is now at ${after.url ?? ''}.` : '';
      return result(`Clicked ${found.label}.${moved}`, after);
    }
    case 'type': {
      const found = await locate(tab, command.target, true);
      note.secretField = found.secret;
      if (command.text.length > 0) {
        await act(tab, { kind: 'type', text: command.text });
      } else {
        await pressKey(tab, 'Backspace');
      }
      if (command.submit) {
        await pressKey(tab, 'Enter');
      }
      const after = command.submit ? await waitForLoad(id) : await chrome.tabs.get(id);
      return result(
        `Typed ${command.text.length} characters into ${found.label}${command.submit ? ' and pressed Enter' : ''}.`,
        after,
      );
    }
    case 'press':
      await pressKey(tab, command.key);
      return result(`Pressed ${command.key}.`, await waitForLoad(id));
    case 'scroll': {
      await act(tab, { kind: 'scroll', dx: command.dx, dy: command.dy });
      await sleep(400);
      const after = await inPage(tab, pageViewport, null);
      return result(
        `Scrolled to ${after.y} of ${Math.max(0, after.page - after.height)} px.`,
        await chrome.tabs.get(id),
      );
    }
    case 'wait_for': {
      if (command.text === undefined) {
        await sleep(command.ms ?? 0);
        return result(`Waited ${command.ms ?? 0} ms.`, await chrome.tabs.get(id));
      }
      const deadline = Date.now() + tabLimits.waitMs;
      for (;;) {
        if ((await inPage(tab, pageHasText, command.text)).found) {
          return result(`The page shows "${command.text}".`, await chrome.tabs.get(id));
        }
        if (Date.now() > deadline) {
          throw new CommandError('failed', `The page did not show "${command.text}" in 30 s.`);
        }
        await sleep(250);
      }
    }
  }
  const after = await waitForLoad(id);
  return result(`The tab is at ${after.url ?? ''}. Title: ${after.title ?? ''}`, after);
};

export async function runTabCommand(order: TabRunOrder): Promise<TabAnswer> {
  return (await runTabOrder(order)).answer;
}

export function runTabOrder(order: TabRunOrder): Promise<TabRunReply> {
  return runTabOrderWith(order, runOnTab, 'Firefox');
}
