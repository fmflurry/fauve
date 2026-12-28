export type BrowserKind = 'chrome' | 'firefox';

export type ChromePanelApi = {
  readonly runtime: {
    readonly onInstalled: { addListener(listener: () => void): void };
    readonly onStartup: { addListener(listener: () => void): void };
  };
  readonly sidePanel: {
    setPanelBehavior(behavior: { openPanelOnActionClick: boolean }): Promise<void>;
    open(options: { tabId: number }): Promise<void>;
  };
};

export type FirefoxPanelApi = {
  readonly action: { readonly onClicked: { addListener(listener: () => void): void } };
  readonly sidebarAction: { open(): Promise<void>; toggle(): Promise<void> };
};

export type CaptureOptions = {
  readonly format: 'jpeg' | 'png';
  readonly quality?: number;
  readonly scale?: number;
};

export type CaptureApi = {
  readonly tabs: {
    captureVisibleTab(windowId: number, options: object): Promise<string>;
  };
};

export type BrowserAdapter = {
  readonly kind: BrowserKind;
  readonly tabControl: 'debugger' | 'scripting';
  installPanelOpener(): void;
  openPanel(tabId: number): Promise<void>;
  captureVisibleTab(windowId: number, options: CaptureOptions): Promise<string>;
};

const ignore = () => undefined;

export function chromeAdapter(api: ChromePanelApi & CaptureApi): BrowserAdapter {
  const openOnAction = () => {
    api.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(ignore);
  };
  return {
    kind: 'chrome',
    tabControl: 'debugger',
    installPanelOpener() {
      api.runtime.onInstalled.addListener(openOnAction);
      api.runtime.onStartup.addListener(openOnAction);
    },
    openPanel(tabId) {
      return api.sidePanel.open({ tabId }).catch(ignore);
    },
    captureVisibleTab(windowId, { format, quality }) {
      return api.tabs.captureVisibleTab(
        windowId,
        quality === undefined ? { format } : { format, quality },
      );
    },
  };
}

export function firefoxAdapter(api: FirefoxPanelApi & CaptureApi): BrowserAdapter {
  return {
    kind: 'firefox',
    tabControl: 'scripting',
    installPanelOpener() {
      api.action.onClicked.addListener(() => {
        api.sidebarAction.toggle().catch(ignore);
      });
    },
    openPanel(_tabId) {
      return api.sidebarAction.open().catch(ignore);
    },
    captureVisibleTab(windowId, { format, quality, scale }) {
      return api.tabs.captureVisibleTab(windowId, {
        format,
        ...(quality === undefined ? {} : { quality }),
        ...(scale === undefined || scale === 1 ? {} : { scale }),
      });
    },
  };
}

export function firefoxApi(): FirefoxPanelApi & CaptureApi {
  const scope = globalThis as { browser?: unknown; chrome?: unknown };
  return (scope.browser ?? scope.chrome) as FirefoxPanelApi & CaptureApi;
}

export function chromeApi(): ChromePanelApi & CaptureApi {
  return chrome as unknown as ChromePanelApi & CaptureApi;
}
