import { setTimeout as delay } from 'node:timers/promises';
import { hideMacChrome } from './mac-chrome.js';
import { publicPage } from './browser-sources.js';
import { chromium, type BrowserContext, type CDPSession, type Page } from 'patchright';
import {
  browserFrameUrlMaxLength,
  browserTabMaxCount,
  browserTabTitleMaxLength,
} from '@fauve/shared';
import { overrideChildTargets, type TargetWire } from './browser-child-targets.js';
import type {
  BrowserPage,
  BrowserTabList,
  BrowserTabs,
  LiveFrame,
  LoginFields,
} from './browser-driver.js';
import {
  browserChannels,
  headlessShellChannel,
  pickBrowser,
  type BrowserIdentity,
} from './browser-identity.js';
import { startPrivateProxy } from './private-proxy.js';

export type BrowserWindowMode = 'minimized' | 'headless';

export type ChromiumLaunchOptions = {
  readonly allowPrivate?: boolean;
  readonly channels?: readonly string[];
  readonly window?: BrowserWindowMode;
  readonly log?: (line: string) => void;
  readonly settle?: Partial<SettleLimits>;
};

export type SettleLimits = {
  readonly totalMs: number;
  readonly networkIdleMs: number;
  readonly quietMs: number;
};

export const settleLimits: SettleLimits = { totalMs: 15_000, networkIdleMs: 5_000, quietMs: 500 };

export async function launchChromiumPage(
  profilePath: string,
  options: ChromiumLaunchOptions = {},
): Promise<BrowserPage> {
  const proxy = await startPrivateProxy(
    options.allowPrivate === true ? { isPrivate: () => false } : {},
  );
  let context: BrowserContext;
  let identity: BrowserIdentity;
  let windowed: boolean;
  const log = options.log ?? ((line: string) => process.stderr.write(`fauve: ${line}\n`));
  try {
    identity = await pickBrowser(options.channels ?? browserChannels);
    if (identity.channel === headlessShellChannel) {
      log(headlessShellMessage);
    }
    const chosen = identity;
    const launched = await launchWindowedOrHeadless(
      wantsWindow(options.window ?? 'headless', chosen.channel),
      (headless) =>
        chromium.launchPersistentContext(profilePath, {
          headless,
          channel: chosen.channel,
          userAgent: chosen.userAgent,
          proxy: { server: proxy.url, bypass: '<-loopback>' },
          serviceWorkers: 'block',
          viewport: null,
          ignoreDefaultArgs: [...ignoredDefaultSwitches],
          args: browserArgs(chosen.userAgent, { windowed: !headless }),
        }),
      log,
    );
    context = launched.context;
    windowed = launched.windowed;
  } catch (error) {
    await proxy.close();
    throw openFailure(error);
  }
  const limits: SettleLimits = { ...settleLimits, ...options.settle };
  let initial: Page;
  let windowViewport: Viewport;
  const tabs: { readonly page: Page; readonly id: string }[] = [];
  const tabIds = new Map<Page, string>();
  const tabTitles = new Map<Page, string>();
  const tabListeners = new Set<(list: BrowserTabList) => void>();
  const requests = new Map<Page, InFlight>();
  let active: Page | undefined;
  let nextTabId = 1;
  let fitted: Viewport | null = null;
  const emulations = new Map<Page, Promise<CDPSession>>();
  let cast: { readonly cdp: CDPSession } | null = null;
  let frameSink: ((frame: LiveFrame) => void) | null = null;
  let work: Promise<void> = Promise.resolve();
  const queued = (step: () => Promise<void>): Promise<void> => {
    const next = work.then(step, step);
    work = next.catch(() => undefined);
    return next;
  };
  const current = (): Page => {
    if (active === undefined) {
      throw new Error('The browser has no open page');
    }
    return active;
  };

  const tabList = (): BrowserTabList => ({
    tabs: tabs.map(({ page: each, id }) => ({
      id,
      title: tabTitles.get(each) ?? '',
      url: each.url().slice(0, browserFrameUrlMaxLength),
    })),
    activeId: active === undefined ? null : (tabIds.get(active) ?? null),
  });
  const emitTabs = (): void => {
    const list = tabList();
    for (const listener of tabListeners) {
      listener(list);
    }
  };
  let emitTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleTabs = (): void => {
    if (emitTimer !== null) {
      return;
    }
    emitTimer = setTimeout(() => {
      emitTimer = null;
      emitTabs();
    }, tabsEmitDelayMs);
  };

  const refreshTitle = async (target: Page): Promise<void> => {
    const title = await target.title().catch(() => '');
    if (!tabIds.has(target)) {
      return;
    }
    if ((tabTitles.get(target) ?? '') === title) {
      return;
    }
    tabTitles.set(target, title.slice(0, browserTabTitleMaxLength));
    scheduleTabs();
  };

  const emulationFor = (target: Page): Promise<CDPSession> => {
    const existing = emulations.get(target);
    if (existing !== undefined) {
      return existing;
    }
    const created = context.newCDPSession(target).then(
      async (session) => {
        if (!tabIds.has(target)) {
          emulations.delete(target);
          await session.detach().catch(() => undefined);
          throw new Error('The tab closed');
        }
        return session;
      },
      (error: unknown) => {
        emulations.delete(target);
        throw error;
      },
    );
    emulations.set(target, created);
    return created;
  };

  const keepMinimized = async (target: Page): Promise<void> => {
    if (!windowed) {
      return;
    }
    await minimizeWindow(await emulationFor(target), context);
  };

  const fitNow = async (target: Page): Promise<void> => {
    if (fitted === null) {
      return;
    }
    const session = await emulationFor(target);
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: fitted.width,
      height: fitted.height,
      deviceScaleFactor: windowed ? botPixelRatio : 0,
      mobile: false,
    });
  };

  const stopCast = async (): Promise<void> => {
    const running = cast;
    cast = null;
    if (running === null) {
      return;
    }
    await running.cdp.send('Page.stopScreencast').catch(() => undefined);
    await running.cdp.detach().catch(() => undefined);
  };

  const startCastOn = async (target: Page): Promise<void> => {
    const cdp = await context.newCDPSession(target);
    const running = { cdp };
    cast = running;
    const frame =
      fitted === null
        ? panelFrame
        : { width: fitted.width * botPixelRatio, height: fitted.height * botPixelRatio };
    cdp.on('Page.screencastFrame', (event) => {
      if (cast !== running) {
        return;
      }
      const tabId = tabIds.get(target);
      frameSink?.({
        jpeg: event.data,
        url: target.url().slice(0, browserFrameUrlMaxLength),
        ...(tabId === undefined ? {} : { tabId }),
      });
      setTimeout(() => {
        cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => undefined);
      }, frameIntervalMs);
    });
    try {
      await cdp.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 70,
        maxWidth: frame.width,
        maxHeight: frame.height,
      });
    } catch (error) {
      if (cast === running) {
        cast = null;
      }
      await cdp.detach().catch(() => undefined);
      throw error;
    }
  };

  const restartCast = async (): Promise<void> => {
    if (frameSink === null) {
      return;
    }
    await stopCast();
    if (active !== undefined) {
      await startCastOn(active);
    }
  };

  const followActive = async (): Promise<void> => {
    const target = active;
    if (target === undefined) {
      return;
    }
    await target.bringToFront().catch(() => undefined);
    await keepMinimized(target).catch(() => {
      if (!target.isClosed()) {
        log('The bot browser window may still be visible on the host.');
      }
    });
    await fitNow(target);
    await restartCast();
    void refreshTitle(target);
  };

  const register = (opened: Page): void => {
    if (tabIds.has(opened)) {
      return;
    }
    if (tabs.length >= browserTabMaxCount) {
      void opened.close().catch(() => undefined);
      return;
    }
    const id = `tab-${nextTabId}`;
    nextTabId += 1;
    tabIds.set(opened, id);
    tabs.push({ page: opened, id });
    tabTitles.set(opened, '');
    requests.set(opened, trackRequests(opened));
    opened.on('close', () => removeTab(opened));
    opened.on('filechooser', (chooser) => {
      void chooser.setFiles([]).catch(() => undefined);
    });
    opened.on('framenavigated', (frame) => {
      if (frame === opened.mainFrame()) {
        scheduleTabs();
        void refreshTitle(opened);
      }
    });
    opened.on('domcontentloaded', () => {
      void refreshTitle(opened);
    });
    opened.on('load', () => {
      void refreshTitle(opened);
    });
    active = opened;
    emitTabs();
    void queued(followActive).catch(() => undefined);
    void refreshTitle(opened);
  };

  const removeTab = (closed: Page): void => {
    const index = tabs.findIndex((tab) => tab.page === closed);
    if (index < 0) {
      return;
    }
    tabs.splice(index, 1);
    tabIds.delete(closed);
    tabTitles.delete(closed);
    requests.delete(closed);
    emulations.delete(closed);
    const wasActive = active === closed;
    if (wasActive) {
      active = (tabs[index] ?? tabs[index - 1])?.page;
    }
    emitTabs();
    if (wasActive) {
      void queued(followActive).catch(() => undefined);
    }
  };

  const gotoOn = async (target: Page, url: string): Promise<void> => {
    try {
      await target.goto(url, { waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs });
    } catch (error) {
      const reason = (error instanceof Error ? error.message : 'navigation failed').split('\n')[0];
      throw new Error(`Could not open ${url}: ${reason}`, { cause: error });
    }
    const landed = target.url();
    if (landed === 'about:blank' || landed.startsWith('chrome-error:')) {
      throw new Error(`Could not open ${url}: the page stayed on ${landed}`);
    }
  };

  const tabApi: BrowserTabs = {
    list: tabList,
    async select(id) {
      const found = tabs.find((tab) => tab.id === id);
      if (found === undefined) {
        throw new Error('That tab is not open');
      }
      if (found.page === active) {
        return;
      }
      active = found.page;
      emitTabs();
      await queued(followActive);
    },
    async close(id) {
      const found = tabs.find((tab) => tab.id === id);
      if (found === undefined) {
        throw new Error('That tab is not open');
      }
      await found.page.close();
    },
    async open(url) {
      const opened = await context.newPage();
      if (url !== undefined) {
        await gotoOn(opened, url);
      }
    },
    onChange(listener) {
      tabListeners.add(listener);
      return () => {
        tabListeners.delete(listener);
      };
    },
  };

  try {
    initial = context.pages()[0] ?? (await context.newPage());
    await preparePage(context, initial, identity);
    context.on('page', (opened) => {
      preparePage(context, opened, identity).catch(() => undefined);
      register(opened);
    });
    register(initial);
    windowViewport = await initial.evaluate<{ width: number; height: number }>(
      '({ width: innerWidth, height: innerHeight })',
    );
  } catch (error) {
    await context.close().catch(() => undefined);
    await proxy.close();
    throw openFailure(error);
  }
  return {
    tabs: tabApi,
    goto(url) {
      return gotoOn(current(), url);
    },
    async ready(selector) {
      await current().locator(selector).first().waitFor({ state: 'visible', timeout: 10_000 });
    },
    async click(selector) {
      await current().click(selector, { timeout: 5_000 });
    },
    async fill(selector, text) {
      await current().fill(selector, text, { timeout: 5_000 });
    },
    async title() {
      return current().title();
    },
    url() {
      return active?.url() ?? 'about:blank';
    },
    settle() {
      const target = current();
      return settlePage(target, limits, (quietMs, capMs) =>
        quietNetwork(requests.get(target), quietMs, capMs),
      );
    },
    async text(options) {
      const page = current();
      const text = await page.innerText('body').catch(() => '');
      if (!options?.includeLinks || !publicPage(page.url())) return text;
      const links = await page
        .evaluate<[string, string][]>(
          `(() => {
        const links = [];
        let heading = '';
        let checked = 0;
        for (const node of document.querySelectorAll('h1,h2,h3,h4,a[href]')) {
          if (++checked > 500 || links.length >= 48) break;
          if (!(node instanceof HTMLElement) || !node.getClientRects().length) continue;
          if (node.tagName !== 'A') heading = node.innerText.trim().slice(0,100);
          else if (!node.innerText.trim() && node.origin === location.origin && node.href.length <= 240) {
            links.push([heading,node.href]);
          }
        }
        return links;
      })()`,
        )
        .catch(() => []);
      const sections = new Map<string, Set<string>>();
      for (const [heading, url] of links) {
        if (!publicPage(url)) continue;
        const urls = sections.get(heading) ?? new Set<string>();
        urls.add(url);
        sections.set(heading, urls);
      }
      return [
        text,
        ...[...sections].map(
          ([heading, urls]) => `Image links — ${heading}\n${[...urls].join('\n')}`,
        ),
      ].join('\n\n');
    },
    // Field placeholders and the Google button iframe are absent from innerText.
    // Return only presence flags, never values, account names or frame URLs.
    async loginFields() {
      return current().evaluate<LoginFields>(`(() => {
        const visible = selector => Array.from(document.querySelectorAll(selector)).some(
          el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
        );
        return {
          identifier: visible('input[autocomplete~="username"],input[autocomplete~="email"],input[type="email"],input[name="username"]'),
          password: visible('input[type="password"]:not([autocomplete~="new-password"])'),
          oneTime: visible('input[autocomplete~="one-time-code"]'),
          google: visible('iframe[src^="https://accounts.google.com/gsi/button"]')
        };
      })()`);
    },
    async screenshotTargets() {
      return current().evaluate<string>(`(() => {
        const targets = [];
        let inspected = 0;
        for (const element of document.querySelectorAll('img, canvas, svg, [id*="map" i], [class*="map" i]')) {
          if (++inspected > 500) break;
          const {width, height} = element.getBoundingClientRect();
          if (width < 180 || height < 100) continue;
          let selector = '';
          for (let node = element; node && node !== document.body; node = node.parentElement) {
            const tag = node.localName;
            const key = node.id ? '#' + CSS.escape(node.id) :
              tag + (node.classList.length ? '.' + CSS.escape(node.classList[0]) : '');
            selector = key + (selector ? ' > ' + selector : '');
            if (selector.length > 200) break;
            if (document.querySelectorAll(selector).length === 1) {
              targets.push(Math.round(width) + '×' + Math.round(height) + ' ' + selector);
              break;
            }
          }
          if (targets.length >= 12) break;
        }
        return targets.join('\\n');
      })()`);
    },
    async screenshot(selector) {
      const target = current();
      const options = {
        type: 'png' as const,
        scale: 'css' as const,
        timeout: 5000,
        mask: [target.locator('input[type="password"]')],
      };
      if (selector === undefined) {
        return target.screenshot(options);
      }
      const element = target.locator(selector).first();
      await element.scrollIntoViewIfNeeded({ timeout: 5000 });
      const box = await element.boundingBox({ timeout: 5000 });
      if (
        !box ||
        box.width < 1 ||
        box.height < 1 ||
        box.width > 4096 ||
        box.height > 4096 ||
        box.width * box.height > 2_000_000
      ) {
        throw new Error('Choose a visible element up to 2 megapixels or capture the viewport.');
      }
      return element.screenshot(options);
    },
    async snapshot() {
      const image = await current().screenshot({
        type: 'jpeg',
        quality: 50,
        scale: 'css',
        caret: 'hide',
        timeout: 5_000,
      });
      return image.toString('base64');
    },
    async close() {
      frameSink = null;
      tabListeners.clear();
      if (emitTimer !== null) {
        clearTimeout(emitTimer);
        emitTimer = null;
      }
      await stopCast();
      await context.close();
      await proxy.close();
    },
    async back() {
      await current().goBack({ waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs });
    },
    async forward() {
      await current().goForward({ waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs });
    },
    async reload() {
      await current().reload({ waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs });
    },
    live: {
      viewport: () => fitted ?? windowViewport,
      async screencast(onFrame) {
        frameSink = onFrame;
        await queued(async () => {
          await stopCast();
          if (active !== undefined) {
            await startCastOn(active);
          }
        });
        return async () => {
          frameSink = null;
          await queued(stopCast);
        };
      },
      async click(x, y) {
        await current().mouse.click(x, y);
      },
      async press(key) {
        await current().keyboard.press(key);
      },
      async insertText(text) {
        await current().keyboard.insertText(text);
      },
      async selection() {
        const answers = await Promise.all(
          current()
            .frames()
            .map((frame) =>
              frame
                .evaluate<unknown>(selectionScript)
                .then(readSelection)
                .catch(() => null),
            ),
        );
        const found = answers.filter((answer) => answer !== null && answer.text.length > 0);
        const chosen = found.find((answer) => answer?.focused === true) ?? found[0];
        return chosen === undefined || chosen === null
          ? { text: '', editable: false }
          : { text: chosen.text, editable: chosen.editable };
      },
      async wheel(x, y, dx, dy) {
        await current().mouse.move(x, y);
        await current().mouse.wheel(dx, dy);
      },
      fit(width, height) {
        return queued(async () => {
          fitted = { width, height };
          await fitNow(current());
          await restartCast();
        });
      },
    },
  };
}

type Viewport = { readonly width: number; readonly height: number };

export const selectionScript = `(() => {
  let el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  const focused = document.hasFocus();
  if (el instanceof HTMLInputElement && el.type === 'password') {
    return { text: '', editable: false, focused };
  }
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    let start = null;
    let end = null;
    try {
      start = el.selectionStart;
      end = el.selectionEnd;
    } catch {}
    if (start !== null && end !== null && end > start) {
      return {
        text: el.value.slice(start, end),
        editable: !el.readOnly && !el.disabled,
        focused,
      };
    }
  }
  const selection = document.getSelection();
  const text = selection === null ? '' : selection.toString();
  const anchor = selection === null ? null : selection.anchorNode;
  const host = anchor === null ? null : anchor.nodeType === 1 ? anchor : anchor.parentElement;
  return { text, editable: host !== null && host.isContentEditable === true, focused };
})()`;

export function readSelection(
  value: unknown,
): { readonly text: string; readonly editable: boolean; readonly focused: boolean } | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const text: unknown = Reflect.get(value, 'text');
  if (typeof text !== 'string') {
    return null;
  }
  return {
    text,
    editable: Reflect.get(value, 'editable') === true,
    focused: Reflect.get(value, 'focused') === true,
  };
}

export function wantsWindow(mode: BrowserWindowMode, channel: string): boolean {
  return mode === 'minimized' && channel !== headlessShellChannel;
}

export async function launchWindowedOrHeadless<T>(
  windowed: boolean,
  launch: (headless: boolean) => Promise<T>,
  log: (line: string) => void,
): Promise<{ readonly context: T; readonly windowed: boolean }> {
  if (!windowed) {
    return { context: await launch(true), windowed: false };
  }
  try {
    return { context: await launch(false), windowed: true };
  } catch (error) {
    const detail = (error instanceof Error ? error.message : '').split('\n')[0] ?? '';
    log(`${windowFallbackMessage}${detail.length === 0 ? '' : ` (${detail})`}`);
    return { context: await launch(true), windowed: false };
  }
}

const windowFallbackMessage =
  'The bot browser failed to start as a window, so it runs headless and Google may refuse its sign-in. A gateway outside the logged-in user session has no screen for one; set FAUVE_BROWSER_WINDOW=headless to silence this.';

export async function minimizeWindow(session: CDPSession, context: BrowserContext): Promise<void> {
  const { windowId } = await session.send('Browser.getWindowForTarget');
  await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
  if (process.platform !== 'darwin') {
    return;
  }
  // Chrome on macOS can acknowledge the command and leave the window on screen.
  // Give the Dock animation time to finish before hiding this golem's Chrome.
  const minimized = async (): Promise<boolean> =>
    (await session.send('Browser.getWindowBounds', { windowId })).bounds.windowState ===
    'minimized';
  if (await minimized()) {
    return;
  }
  await delay(350);
  if (!(await minimized())) {
    await hideMacChrome(context);
  }
}

const botPixelRatio = 2;

const windowArgs = [
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--deny-permission-prompts',
  `--force-device-scale-factor=${botPixelRatio}`,
];

export const ignoredDefaultSwitches = [
  '--enable-automation',
  '--disable-field-trial-config',
  '--disable-background-networking',
  '--use-mock-keychain',
  '--password-store=basic',
] as const;

export function browserArgs(
  userAgent: string,
  options: { readonly windowed?: boolean } = {},
): string[] {
  return [
    ...(options.windowed === true ? windowArgs : []),
    '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--disable-blink-features=AutomationControlled',
    `--user-agent=${userAgent}`,
    `--window-size=${botWindow.width},${botWindow.height}`,
    `--screen-info={${botScreen.width * botPixelRatio}x${botScreen.height * botPixelRatio} devicePixelRatio=${botPixelRatio}}`,
    `--disable-features=${disabledFeatures.join(',')}`,
  ];
}

const botWindow = { width: 1440, height: 900 };
const botScreen = { width: 1920, height: 1080 };
const panelFrame = { width: 1280, height: 800 };

const disabledFeatures = [
  'AvoidUnnecessaryBeforeUnloadCheckSync',
  'BoundaryEventDispatchTracksNodeRemoval',
  'DestroyProfileOnBrowserClose',
  'DialMediaRouteProvider',
  'GlobalMediaControls',
  'HttpsUpgrades',
  'LensOverlay',
  'MediaRouter',
  'PaintHolding',
  'Translate',
  'AutoDeElevate',
  'RenderDocument',
  'OptimizationHints',
];

const headlessShellMessage =
  'The bot browser is the headless shell, which websites detect. Install Google Chrome on this host, or run `pnpm --filter @fauve/gateway exec patchright install chromium`.';

async function preparePage(
  context: BrowserContext,
  page: Page,
  identity: BrowserIdentity,
): Promise<void> {
  const session = await context.newCDPSession(page);
  await session.send('Page.enable');
  await session.send('Page.addScriptToEvaluateOnNewDocument', {
    source: muteMediaScript,
    worldName: muteWorldName,
    runImmediately: true,
  });
  const override = {
    userAgent: identity.userAgent,
    userAgentMetadata: {
      ...identity.hints,
      brands: [...identity.hints.brands],
      fullVersionList: [...identity.hints.fullVersionList],
    },
  };
  await session.send('Emulation.setUserAgentOverride', override);
  await overrideChildTargets(sessionWire(session), override);
}

const childTargetEvents = [
  'Target.attachedToTarget',
  'Target.receivedMessageFromTarget',
  'Target.detachedFromTarget',
] as const;

function sessionWire(session: CDPSession): TargetWire {
  const send = session.send.bind(session) as (method: string, params: object) => Promise<unknown>;
  return {
    send,
    onEvent: (listener) => {
      for (const name of childTargetEvents) {
        session.on(name, (params) => {
          listener(name, params);
        });
      }
    },
  };
}

const muteWorldName = 'fauve-mute';

export const muteMediaScript = `(() => {
  const mute = (event) => {
    const media = event.target;
    if (media instanceof HTMLMediaElement && !media.muted) {
      media.muted = true;
    }
  };
  for (const type of ['loadstart', 'play', 'playing', 'volumechange']) {
    document.addEventListener(type, mute, true);
  }
})();`;

const domQuietScript = (quietMs: number, capMs: number): string => `new Promise((resolve) => {
  const root = document.documentElement;
  if (root === null) {
    resolve(false);
    return;
  }
  let quiet;
  const done = (stable) => {
    observer.disconnect();
    clearTimeout(quiet);
    clearTimeout(cap);
    resolve(stable);
  };
  const observer = new MutationObserver(() => {
    clearTimeout(quiet);
    quiet = setTimeout(() => done(true), ${quietMs});
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  quiet = setTimeout(() => done(true), ${quietMs});
  const cap = setTimeout(() => done(false), ${capMs});
})`;

export type InFlight = { count: number; changedAt: number };

function trackRequests(page: Page): InFlight {
  const inFlight: InFlight = { count: 0, changedAt: Date.now() };
  const change = (by: number): void => {
    inFlight.count = Math.max(0, inFlight.count + by);
    inFlight.changedAt = Date.now();
  };
  page.on('request', () => change(1));
  page.on('requestfinished', () => change(-1));
  page.on('requestfailed', () => change(-1));
  return inFlight;
}

export async function quietNetwork(
  inFlight: InFlight | undefined,
  quietMs: number,
  capMs: number,
): Promise<void> {
  if (inFlight === undefined) {
    return;
  }
  const deadline = Date.now() + capMs;
  const since = Date.now();
  while (Date.now() < deadline) {
    if (inFlight.count === 0 && Date.now() - Math.max(inFlight.changedAt, since) >= quietMs) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export async function settlePage(
  page: Page,
  limits: SettleLimits,
  networkQuiet: (quietMs: number, capMs: number) => Promise<void>,
): Promise<void> {
  const deadline = Date.now() + limits.totalMs;
  const left = (): number => deadline - Date.now();
  if (left() > 0) {
    await page.waitForLoadState('load', { timeout: left() }).catch(() => undefined);
  }
  const idle = Math.min(limits.networkIdleMs, left());
  if (idle > 0) {
    await networkQuiet(limits.quietMs, idle);
  }
  while (left() > limits.quietMs / 2) {
    const room = left();
    const outcome = await withinMs(
      page.evaluate<boolean>(domQuietScript(limits.quietMs, room)).then(
        () => 'done' as const,
        () => 'gone' as const,
      ),
      room + 100,
    );
    if (outcome !== 'gone') {
      return;
    }
    if (page.isClosed()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function withinMs<T>(promise: Promise<T>, ms: number): Promise<T | 'late'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), ms);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

const frameIntervalMs = 100;

const tabsEmitDelayMs = 120;

const navigationTimeoutMs = 30_000;

function openFailure(error: unknown): Error {
  const detail = (error instanceof Error ? error.message : '').split('\n')[0] ?? '';
  return new Error(
    detail.length === 0 ? 'The browser failed to open' : `The browser failed to open: ${detail}`,
    { cause: error },
  );
}
