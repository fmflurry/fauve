import type { TabAnswer } from '@fauve/shared';
import type { GolemTabAnswer } from '@fauve/shared';
import type { BrowserAdapter } from './core/browser-adapter';
import { readGolemRunRequest, type GolemRunOrder } from './core/golem-messages';
import { capturedPageKey } from './core/captured-page';
import { capturePage, readTabFrame } from './core/page-capture';
import { webOrigin } from './core/tab-approvals';
import {
  isCaptureRequest,
  isTabHoldRequest,
  readTabRunRequest,
  type CaptureAnswer,
  type TabRunOrder,
  type TabRunReply,
} from './core/tab-messages';

const menuId = 'send-page';

export type TabExecutor = {
  installTabExecutor(): void;
  holdTabs(now?: number): void;
  runTabCommand(order: TabRunOrder): Promise<TabAnswer>;
  runTabOrder(order: TabRunOrder): Promise<TabRunReply>;
};

export type GolemExecutor = (order: GolemRunOrder) => Promise<GolemTabAnswer>;

export function startBackground(
  browser: BrowserAdapter,
  executor: TabExecutor,
  golems: GolemExecutor,
): void {
  browser.installPanelOpener();

  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: menuId,
        title: 'Send this page to the golem',
        contexts: ['page', 'selection'],
      });
    });
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== menuId || tab?.id === undefined || tab.id < 0) {
      return;
    }
    const tabId = tab.id;
    void browser.openPanel(tabId);
    void capturePage(tab, info.selectionText, () => readTabFrame(tabId), undefined, true).then(
      (page) => chrome.storage.session.set({ [capturedPageKey]: page }),
    );
  });

  executor.installTabExecutor();

  const ownPages = chrome.runtime.getURL('');
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !(sender.url ?? '').startsWith(ownPages)) {
      return false;
    }
    if (isCaptureRequest(message)) {
      void captureVisible(browser, executor).then(sendResponse);
      return true;
    }
    if (isTabHoldRequest(message)) {
      executor.holdTabs();
      return false;
    }
    const golem = readGolemRunRequest(message);
    if (golem !== null) {
      void golems(golem).then(sendResponse);
      return true;
    }
    const order = readTabRunRequest(message);
    if (order === null) {
      return false;
    }
    void executor.runTabOrder(order).then(sendResponse);
    return true;
  });
}

async function captureVisible(
  browser: BrowserAdapter,
  executor: TabExecutor,
): Promise<CaptureAnswer> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id === undefined) {
    return { ok: false, error: 'No tab is active.' };
  }
  try {
    const dataUrl = await browser.captureVisibleTab(tab.windowId, { format: 'png' });
    return { ok: true, dataUrl };
  } catch {
    const answer = await executor.runTabCommand({
      command: { kind: 'screenshot', tabId: String(tab.id) },
      origin: webOrigin(tab.url ?? ''),
    });
    if (answer.ok && answer.result.image !== null) {
      return { ok: true, dataUrl: `data:image/jpeg;base64,${answer.result.image}` };
    }
    return {
      ok: false,
      error: answer.ok
        ? 'The tab could not be captured.'
        : `The tab could not be captured: ${answer.error}`,
    };
  }
}
