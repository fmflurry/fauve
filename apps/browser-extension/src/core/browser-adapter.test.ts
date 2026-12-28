import { afterEach, describe, expect, it, vi } from 'vitest';
import { chromeAdapter, firefoxAdapter, firefoxApi } from './browser-adapter';

function chromeFake() {
  const installed: (() => void)[] = [];
  const startup: (() => void)[] = [];
  const api = {
    runtime: {
      onInstalled: { addListener: (listener: () => void) => installed.push(listener) },
      onStartup: { addListener: (listener: () => void) => startup.push(listener) },
    },
    sidePanel: {
      setPanelBehavior: vi.fn(async (_behavior: { openPanelOnActionClick: boolean }) => undefined),
      open: vi.fn(async (_options: { tabId: number }) => undefined),
    },
    tabs: { captureVisibleTab: vi.fn(async (_window: number, _options: object) => 'data:x') },
  };
  return { api, installed, startup };
}

function firefoxFake() {
  const clicked: (() => void)[] = [];
  const api = {
    action: { onClicked: { addListener: (listener: () => void) => clicked.push(listener) } },
    sidebarAction: {
      open: vi.fn(async () => undefined),
      toggle: vi.fn(async () => undefined),
    },
    tabs: { captureVisibleTab: vi.fn(async (_window: number, _options: object) => 'data:y') },
  };
  return { api, clicked };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('on Chrome', () => {
  it('opens the side panel on the toolbar click, set at install and at every start', () => {
    const { api, installed, startup } = chromeFake();
    const browser = chromeAdapter(api);
    expect(browser).toMatchObject({ kind: 'chrome', tabControl: 'debugger' });
    browser.installPanelOpener();
    expect(api.sidePanel.setPanelBehavior).not.toHaveBeenCalled();
    installed.forEach((listener) => listener());
    startup.forEach((listener) => listener());
    expect(api.sidePanel.setPanelBehavior).toHaveBeenCalledTimes(2);
    expect(api.sidePanel.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
  });

  it('opens the panel beside the tab, and swallows a refusal', async () => {
    const { api } = chromeFake();
    api.sidePanel.open.mockRejectedValueOnce(new Error('no gesture'));
    const browser = chromeAdapter(api);
    await expect(browser.openPanel(7)).resolves.toBeUndefined();
    expect(api.sidePanel.open).toHaveBeenCalledWith({ tabId: 7 });
  });

  it('captures with the options Chrome takes, never a scale', async () => {
    const { api } = chromeFake();
    const browser = chromeAdapter(api);
    expect(await browser.captureVisibleTab(1, { format: 'png' })).toBe('data:x');
    await browser.captureVisibleTab(1, { format: 'jpeg', quality: 50, scale: 0.4 });
    expect(api.tabs.captureVisibleTab.mock.calls).toEqual([
      [1, { format: 'png' }],
      [1, { format: 'jpeg', quality: 50 }],
    ]);
  });
});

describe('on Firefox', () => {
  it('toggles the sidebar on the toolbar click, from a listener added at once', () => {
    const { api, clicked } = firefoxFake();
    const browser = firefoxAdapter(api);
    expect(browser).toMatchObject({ kind: 'firefox', tabControl: 'scripting' });
    browser.installPanelOpener();
    expect(clicked).toHaveLength(1);
    clicked[0]?.();
    expect(api.sidebarAction.toggle).toHaveBeenCalledTimes(1);
  });

  it('opens the sidebar for a menu click, and swallows a refusal', async () => {
    const { api } = firefoxFake();
    api.sidebarAction.open.mockRejectedValueOnce(new Error('needs user input'));
    await expect(firefoxAdapter(api).openPanel(7)).resolves.toBeUndefined();
    expect(api.sidebarAction.open).toHaveBeenCalledTimes(1);
  });

  it('asks Firefox to scale the picture, and leaves the scale out at 1', async () => {
    const { api } = firefoxFake();
    const browser = firefoxAdapter(api);
    await browser.captureVisibleTab(2, { format: 'png' });
    await browser.captureVisibleTab(2, { format: 'jpeg', quality: 70, scale: 1 });
    await browser.captureVisibleTab(2, { format: 'jpeg', quality: 40, scale: 0.4 });
    expect(api.tabs.captureVisibleTab.mock.calls).toEqual([
      [2, { format: 'png' }],
      [2, { format: 'jpeg', quality: 70 }],
      [2, { format: 'jpeg', quality: 40, scale: 0.4 }],
    ]);
  });

  it('takes the browser namespace when Firefox has one, else chrome', () => {
    const own = { sidebarAction: {} };
    vi.stubGlobal('chrome', { tabs: {} });
    vi.stubGlobal('browser', own);
    expect(firefoxApi()).toBe(own);
    vi.stubGlobal('browser', undefined);
    expect(firefoxApi()).toBe(globalThis.chrome);
  });
});
