import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserCopyResult, BrowserInput } from '@fauve/shared';
import { browserCopyMaxLength, browserFrameUrlMaxLength } from '@fauve/shared';
import { isPrivateHost } from './private-target.js';

const botIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BrowserPhase = 'closed' | 'running' | 'taken_over' | 'signing_in';

export type BrowserStatus = {
  readonly botId: string;
  readonly phase: BrowserPhase;
  readonly profilePath: string;
  readonly lastUrl: string | null;
};

export type LoginFields = {
  identifier: boolean;
  password: boolean;
  oneTime: boolean;
  google: boolean;
};

export type BrowserPage = {
  goto(url: string): Promise<void>;
  ready?(selector: string): Promise<void>;
  click(selector: string): Promise<void>;
  fill(selector: string, text: string): Promise<void>;
  title(): Promise<string>;
  url(): string;
  back?(): Promise<void>;
  forward?(): Promise<void>;
  reload?(): Promise<void>;
  settle?(): Promise<void>;
  text(options?: { readonly includeLinks: boolean }): Promise<string>;
  loginFields?(): Promise<LoginFields>;
  snapshot?(): Promise<string>;
  screenshotTargets?(): Promise<string>;
  screenshot?(selector?: string): Promise<Buffer>;
  close(): Promise<void>;
  readonly live?: LivePage;
  readonly liveUnavailableReason?: string;
  readonly tabs?: BrowserTabs;
};

export type BrowserTab = {
  readonly id: string;
  readonly title: string;
  readonly url: string;
};

export type BrowserTabList = {
  readonly tabs: readonly BrowserTab[];
  readonly activeId: string | null;
};

export type BrowserTabs = {
  list(): BrowserTabList;
  select(id: string): Promise<void>;
  close(id: string): Promise<void>;
  open(url?: string): Promise<void>;
  onChange(listener: (list: BrowserTabList) => void): () => void;
};

export type LiveFrame = {
  readonly jpeg: string;
  readonly url: string;
  readonly tabId?: string;
};

export type LivePage = {
  viewport(): { readonly width: number; readonly height: number };
  screencast(onFrame: (frame: LiveFrame) => void): Promise<() => Promise<void>>;
  click(x: number, y: number): Promise<void>;
  press(key: string): Promise<void>;
  insertText(text: string): Promise<void>;
  selection?(): Promise<PageSelection>;
  wheel(x: number, y: number, dx: number, dy: number): Promise<void>;
  fit(width: number, height: number): Promise<void>;
};

export type PageSelection = { readonly text: string; readonly editable: boolean };

export type LiveViewer = {
  frame(frame: LiveFrame): void;
  tabs?(list: BrowserTabList): void;
  end(): void;
};

type Watch = {
  readonly viewers: Set<LiveViewer>;
  readonly stop: Promise<() => Promise<void>>;
  last: LiveFrame | null;
};

function takenOver(session: { readonly phase: BrowserPhase }): boolean {
  return session.phase === 'taken_over';
}

function notSigningIn(session: { readonly phase: BrowserPhase }): void {
  if (session.phase === 'signing_in') {
    throw new Error(signingInMessage);
  }
}

export class PageError extends Error {}

export class BrowserTakenOverError extends Error {
  constructor() {
    super('The browser is taken over');
  }
}

export class BrowserLiveUnavailableError extends Error {}

export const simulatedBrowserMessage =
  'The gateway uses FAUVE_BROWSER_DRIVER=fake: navigation is simulated and live view is unavailable. Set it to playwright or unset it on the gateway host, then restart the gateway.';

async function onPage<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    throw new PageError(error instanceof Error ? error.message : 'The page failed', {
      cause: error,
    });
  }
}

export type BrowserLauncher = (profilePath: string) => Promise<BrowserPage>;

export type SignInWindow = {
  readonly closed: Promise<void>;
  close(): Promise<void>;
};

export type SignInLauncher = (profilePath: string, url: string) => Promise<SignInWindow>;

export const signingInMessage =
  "The agent's browser is open on the host for a sign-in; press Done when you are signed in";

export const signInUnavailableMessage =
  'This gateway cannot open a plain Chrome for a sign-in; it needs Google Chrome or Chromium and FAUVE_BROWSER_DRIVER=playwright';

const defaultSignInUrl = 'https://accounts.google.com/';

type Session = {
  phase: BrowserPhase;
  takeoverId: number;
  lastUrl: string | null;
  page: BrowserPage | null;
  signIn: SignInWindow | null;
  signingIn: Promise<void> | null;
  opening: Promise<BrowserPage> | null;
  untabs: (() => void) | null;
};

export function parseBrowserUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
    return null;
  }
  return url.toString();
}

export function ownerAddress(typed: string): string {
  const address = typed.trim();
  return /^(https?:|[a-z][a-z\d+.-]*:\/\/)/i.test(address) ? address : `https://${address}`;
}

function statusUrl(url: string): string {
  return url.slice(0, browserFrameUrlMaxLength);
}

export function createMemoryBrowserLauncher(): BrowserLauncher {
  return async (profilePath) => {
    mkdirSync(profilePath, { recursive: true });
    writeFileSync(path.join(profilePath, 'profile.txt'), 'fauve-profile', { encoding: 'utf8' });
    return {
      liveUnavailableReason: simulatedBrowserMessage,
      async goto() {
        return undefined;
      },
      async click() {
        return undefined;
      },
      async fill() {
        return undefined;
      },
      async title() {
        return '';
      },
      url() {
        return 'about:blank';
      },
      async text() {
        return '';
      },
      async close() {
        return undefined;
      },
    };
  };
}

export const privateTargetMessage = 'Local and private network addresses are blocked';

export const browserTabChangedMessage = 'The browser switched to another tab';

export function createBrowserDriver(
  root: string,
  launch: BrowserLauncher,
  isPrivate: (hostname: string) => Promise<boolean> = isPrivateHost,
  launchSignIn?: SignInLauncher,
) {
  const sessions = new Map<string, Session>();

  const profilePath = (botId: string): string => {
    if (!botIdPattern.test(botId)) {
      throw new Error('Agent id is invalid');
    }
    return path.resolve(root, botId);
  };

  const sessionFor = (botId: string): Session => {
    const existing = sessions.get(botId);
    if (existing) {
      return existing;
    }
    const created: Session = {
      phase: 'closed',
      takeoverId: 0,
      lastUrl: null,
      page: null,
      signIn: null,
      signingIn: null,
      opening: null,
      untabs: null,
    };
    sessions.set(botId, created);
    return created;
  };

  const launchFor = async (botId: string, session: Session): Promise<BrowserPage> => {
    try {
      const page = await launch(profilePath(botId));
      if (sessions.get(botId) !== session) {
        await page.close();
        throw new Error('The browser failed to open');
      }
      if (session.phase === 'signing_in') {
        await page.close();
        throw new Error(signingInMessage);
      }
      session.page = page;
      listenToTabs(botId, session, page);
      return page;
    } catch (error) {
      const detail = (error instanceof Error ? error.message : '').split('\n')[0] ?? '';
      if (detail === signingInMessage) {
        throw error;
      }
      const message =
        detail.length === 0
          ? 'The browser failed to open'
          : detail.startsWith('The browser failed to open')
            ? detail
            : `The browser failed to open: ${detail}`;
      throw new Error(message, { cause: error });
    }
  };

  const launched = (botId: string, session: Session): Promise<BrowserPage> => {
    if (session.page) {
      return Promise.resolve(session.page);
    }
    session.opening ??= launchFor(botId, session).finally(() => {
      session.opening = null;
    });
    return session.opening;
  };

  const openPage = async (botId: string): Promise<BrowserPage> => {
    const session = sessionFor(botId);
    notSigningIn(session);
    if (session.phase === 'taken_over') {
      throw new BrowserTakenOverError();
    }
    if (session.page) {
      return session.page;
    }
    const page = await launched(botId, session);
    if (!takenOver(session)) {
      session.phase = 'running';
    }
    return page;
  };

  const keptTakenOver = (botId: string): void => {
    notSigningIn(sessionFor(botId));
    if (sessionFor(botId).phase === 'taken_over') {
      throw new BrowserTakenOverError();
    }
  };

  const release = (session: Session): void => {
    if (!takenOver(session)) {
      throw new Error('The browser is not taken over');
    }
    session.phase = 'running';
  };

  const readablePage = (botId: string): BrowserPage => {
    const session = sessionFor(botId);
    keptTakenOver(botId);
    if (session.page === null) {
      throw new Error('No page is open yet; open one first');
    }
    return session.page;
  };

  const publicUrl = async (url: string): Promise<string> => {
    const parsed = parseBrowserUrl(url);
    if (parsed === null) {
      throw new Error('Browser URL must be http or https');
    }
    if (await isPrivate(new URL(parsed).hostname)) {
      throw new Error(privateTargetMessage);
    }
    return parsed;
  };

  const navigateNow = async (botId: string, url: string): Promise<string> => {
    const parsed = await publicUrl(url);
    const page = await openPage(botId);
    keptTakenOver(botId);
    await onPage(() => page.goto(parsed));
    const session = sessionFor(botId);
    notSigningIn(session);
    session.lastUrl = statusUrl(parsed);
    keptTakenOver(botId);
    session.phase = 'running';
    return parsed;
  };

  const keptSite = (page: BrowserPage, host: string | undefined): void => {
    if (host !== undefined && URL.parse(page.url())?.host !== host) {
      throw new Error('The page moved to another site since the owner allowed this step');
    }
  };

  const switchedTab = (page: BrowserPage, tabId: string | undefined): boolean => {
    if (tabId === undefined) {
      return false;
    }
    const shown = page.tabs?.list().activeId;
    return shown !== null && shown !== undefined && shown !== tabId;
  };

  const signInNow = async (
    botId: string,
    session: Session,
    launchPlain: SignInLauncher,
    target: string,
  ): Promise<void> => {
    if (session.signIn !== null) {
      return;
    }
    session.phase = 'signing_in';
    await (session.opening ?? Promise.resolve()).catch(() => undefined);
    session.phase = 'signing_in';
    session.untabs?.();
    session.untabs = null;
    endWatch(botId);
    const page = session.page;
    session.page = null;
    session.lastUrl = null;
    await page?.close().catch(() => undefined);
    session.phase = 'signing_in';
    let opened: SignInWindow;
    try {
      opened = await launchPlain(profilePath(botId), target);
    } catch (error) {
      session.phase = 'closed';
      throw error;
    }
    if (sessions.get(botId) !== session) {
      await opened.close();
      return;
    }
    session.signIn = opened;
    session.phase = 'signing_in';
    void opened.closed.then(() => {
      if (session.signIn === opened) {
        session.signIn = null;
        session.phase = 'closed';
      }
    });
  };

  const queues = new Map<string, Promise<unknown>>();
  const inTurn = <T>(botId: string, step: () => Promise<T>): Promise<T> => {
    const next = (queues.get(botId) ?? Promise.resolve()).then(step, step);
    queues.set(
      botId,
      next.catch(() => undefined),
    );
    return next;
  };

  const act = (
    botId: string,
    selector: string,
    host: string | undefined,
    action: (page: BrowserPage) => Promise<void>,
  ): Promise<void> =>
    inTurn(botId, async () => {
      const page = await openPage(botId);
      keptTakenOver(botId);
      await onPage(async () => page.ready?.(selector));
      keptTakenOver(botId);
      keptSite(page, host);
      await onPage(() => action(page));
      keptTakenOver(botId);
    });

  const watches = new Map<string, Watch>();

  const endWatch = (botId: string): void => {
    const watch = watches.get(botId);
    watches.delete(botId);
    if (watch === undefined) {
      return;
    }
    for (const viewer of watch.viewers) {
      viewer.end();
    }
    void watch.stop.then((stop) => stop()).catch(() => undefined);
  };

  const live = (page: BrowserPage): LivePage => {
    if (page.live === undefined) {
      throw new BrowserLiveUnavailableError(
        page.liveUnavailableReason ?? 'This browser has no live view',
      );
    }
    return page.live;
  };

  const listenToTabs = (botId: string, session: Session, page: BrowserPage): void => {
    session.untabs?.();
    session.untabs =
      page.tabs?.onChange((list) => {
        const viewers = watches.get(botId)?.viewers;
        if (viewers !== undefined) {
          for (const viewer of viewers) {
            viewer.tabs?.(list);
          }
        }
        if (list.tabs.length === 0) {
          session.untabs?.();
          session.untabs = null;
          session.page = null;
          session.phase = 'closed';
          session.lastUrl = null;
          endWatch(botId);
          void page.close().catch(() => undefined);
          return;
        }
        const activeTab = list.tabs.find((tab) => tab.id === list.activeId);
        if (activeTab !== undefined) {
          session.lastUrl = statusUrl(activeTab.url);
        }
      }) ?? null;
  };

  return {
    async watch(botId: string, viewer: LiveViewer): Promise<() => void> {
      const page = sessions.get(botId)?.page;
      if (page === undefined || page === null) {
        throw new Error('The browser is closed');
      }
      let watch = watches.get(botId);
      if (watch === undefined) {
        const viewers = new Set<LiveViewer>();
        const created: Watch = {
          viewers,
          last: null,
          stop: live(page).screencast((frame) => {
            created.last = frame;
            for (const each of viewers) {
              each.frame(frame);
            }
          }),
        };
        watch = created;
        watches.set(botId, watch);
      }
      const joined = watch;
      joined.viewers.add(viewer);
      try {
        await joined.stop;
      } catch (error) {
        joined.viewers.delete(viewer);
        if (watches.get(botId) === joined) {
          watches.delete(botId);
        }
        throw new Error('The live view failed to start', { cause: error });
      }
      if (joined.last !== null) {
        viewer.frame(joined.last);
      }
      const list = page.tabs?.list();
      if (list !== undefined) {
        viewer.tabs?.(list);
      }
      return () => {
        joined.viewers.delete(viewer);
        if (joined.viewers.size === 0 && watches.get(botId) === joined) {
          watches.delete(botId);
          void joined.stop.then((stop) => stop()).catch(() => undefined);
        }
      };
    },
    async open(botId: string, url?: string): Promise<void> {
      const parsed = url === undefined ? null : await publicUrl(ownerAddress(url));
      const session = sessionFor(botId);
      notSigningIn(session);
      session.takeoverId++;
      session.phase = 'taken_over';
      let page: BrowserPage;
      try {
        page = await launched(botId, session);
      } catch (error) {
        if (session.page === null && session.phase === 'taken_over') {
          session.phase = 'closed';
        }
        throw error;
      }
      if (parsed !== null) {
        await onPage(() => page.goto(parsed));
        session.lastUrl = statusUrl(parsed);
      }
    },
    async input(botId: string, input: BrowserInput): Promise<void> {
      const session = sessions.get(botId);
      const page = session?.page;
      if (session?.phase !== 'taken_over' || page === undefined || page === null) {
        throw new Error('The browser is not taken over');
      }
      if (input.kind === 'tab-open' || input.kind === 'tab-select' || input.kind === 'tab-close') {
        const tabs = page.tabs;
        if (tabs === undefined) {
          throw new Error('The browser has no tabs');
        }
        if (input.kind === 'tab-open') {
          const parsed =
            input.url === undefined ? undefined : await publicUrl(ownerAddress(input.url));
          if (!takenOver(session)) {
            throw new Error('The browser is not taken over');
          }
          await onPage(async () => {
            await tabs.open(parsed);
          });
        } else if (input.kind === 'tab-select') {
          await onPage(() => tabs.select(input.tabId));
        } else {
          await onPage(() => tabs.close(input.tabId));
        }
        const list = tabs.list();
        const activeTab = list.tabs.find((tab) => tab.id === list.activeId);
        session.lastUrl = activeTab === undefined ? null : statusUrl(activeTab.url);
        return;
      }
      if (input.kind !== 'viewport' && switchedTab(page, input.tabId)) {
        throw new Error(browserTabChangedMessage);
      }
      if (input.kind === 'navigate') {
        const parsed = await publicUrl(ownerAddress(input.url));
        if (!takenOver(session)) {
          throw new Error('The browser is not taken over');
        }
        if (switchedTab(page, input.tabId)) {
          throw new Error(browserTabChangedMessage);
        }
        await onPage(() => page.goto(parsed));
        session.lastUrl = statusUrl(parsed);
        return;
      }
      if (input.kind === 'back' || input.kind === 'forward' || input.kind === 'reload') {
        const { kind } = input;
        await onPage(async () => {
          if (kind === 'back') {
            await page.back?.();
          } else if (kind === 'forward') {
            await page.forward?.();
          } else {
            await page.reload?.();
          }
        });
        session.lastUrl = statusUrl(page.url());
        return;
      }
      const screen = live(page);
      await onPage(async () => {
        const { width, height } = screen.viewport();
        switch (input.kind) {
          case 'click':
            return screen.click(input.x * width, input.y * height);
          case 'scroll':
            return screen.wheel(input.x * width, input.y * height, input.dx, input.dy);
          case 'key':
            return screen.press(input.key);
          case 'text':
            return screen.insertText(input.text);
          case 'paste':
            return screen.insertText(input.text);
          case 'viewport':
            return screen.fit(input.width, input.height);
        }
      });
    },
    async copy(
      botId: string,
      request: { readonly cut?: boolean; readonly tabId?: string } = {},
    ): Promise<BrowserCopyResult> {
      const session = sessions.get(botId);
      const page = session?.page;
      if (session?.phase !== 'taken_over' || page === undefined || page === null) {
        throw new Error('The browser is not taken over');
      }
      if (switchedTab(page, request.tabId)) {
        throw new Error(browserTabChangedMessage);
      }
      const screen = live(page);
      const read = screen.selection;
      if (read === undefined) {
        throw new BrowserLiveUnavailableError('This browser cannot copy from its page');
      }
      const selected = await onPage(() => read.call(screen));
      if (request.cut === true && selected.editable && selected.text.length > 0) {
        await onPage(() => screen.press('Delete'));
      }
      return {
        text: selected.text.slice(0, browserCopyMaxLength),
        truncated: selected.text.length > browserCopyMaxLength,
      };
    },
    status(botId: string): BrowserStatus {
      const session = sessionFor(botId);
      return {
        botId,
        phase: session.phase,
        profilePath: profilePath(botId),
        lastUrl: session.lastUrl,
      };
    },
    navigate(botId: string, url: string): Promise<string> {
      return inTurn(botId, () => navigateNow(botId, url));
    },
    click(botId: string, selector: string, host?: string): Promise<void> {
      return act(botId, selector, host, (page) => page.click(selector));
    },
    fill(botId: string, selector: string, text: string, host?: string): Promise<void> {
      return act(botId, selector, host, (page) => page.fill(selector, text));
    },
    currentUrl(botId: string): string | null {
      return sessions.get(botId)?.page?.url() ?? null;
    },
    async glance(botId: string): Promise<{ url: string; title: string } | null> {
      const page = sessions.get(botId)?.page ?? null;
      if (page === null) {
        return null;
      }
      return { url: page.url(), title: await page.title().catch(() => '') };
    },
    async thumbnail(botId: string): Promise<string | null> {
      const page = sessions.get(botId)?.page ?? null;
      if (page?.snapshot === undefined) {
        return null;
      }
      return page.snapshot().catch(() => null);
    },
    screenshot(botId: string, url: string, selector?: string): Promise<Buffer> {
      return inTurn(botId, async () => {
        const page = readablePage(botId);
        const tab = page.tabs?.list().activeId;
        const check = () => {
          if (
            readablePage(botId) !== page ||
            page.url() !== url ||
            page.tabs?.list().activeId !== tab
          ) {
            throw new Error('The page changed. Check it before taking a screenshot.');
          }
        };
        check();
        const capture = page.screenshot;
        if (!capture) {
          throw new Error('This browser cannot take screenshots.');
        }
        const image = await onPage(() => capture.call(page, selector));
        check();
        return image;
      });
    },
    async read(
      botId: string,
      options: { readonly settled?: boolean; readonly forScreenshot?: boolean } = {},
    ): Promise<{
      url: string;
      title: string;
      text: string;
      targets?: string;
      loginFields?: LoginFields;
    }> {
      if (options.settled === true) {
        await readablePage(botId)
          .settle?.()
          .catch(() => undefined);
      }
      const page = readablePage(botId);
      const targets = options.forScreenshot ? await page.screenshotTargets?.().catch(() => '') : '';
      const text = await page.text({ includeLinks: options.settled === true });
      const loginFields = options.settled
        ? await page.loginFields?.().catch(() => undefined)
        : undefined;
      return {
        url: page.url(),
        title: await page.title(),
        text,
        ...(targets ? { targets } : {}),
        ...(loginFields ? { loginFields } : {}),
      };
    },
    takeover(botId: string): void {
      const session = sessionFor(botId);
      notSigningIn(session);
      if (session.phase !== 'running') {
        throw new Error('The browser is closed');
      }
      session.takeoverId++;
      session.phase = 'taken_over';
    },
    release(botId: string): void {
      release(sessionFor(botId));
    },
    prepareReclaim(botId: string): (() => void) | null {
      const session = sessionFor(botId);
      notSigningIn(session);
      if (session.phase === 'running') return null;
      if (!takenOver(session) || !session.page) {
        throw new Error('No page is open yet; open one first');
      }
      // The owner can release and take over the same tab again while approval is pending.
      const { takeoverId, page } = session;
      const tab = page.tabs?.list().activeId;
      const url = page.url();
      return () => {
        if (
          sessions.get(botId) !== session ||
          session.takeoverId !== takeoverId ||
          session.page !== page ||
          page.tabs?.list().activeId !== tab ||
          page.url() !== url
        ) {
          throw new Error('Browser control or the page changed while waiting for approval.');
        }
        release(session);
      };
    },
    async startSignIn(botId: string, url?: string): Promise<void> {
      if (launchSignIn === undefined) {
        throw new Error(signInUnavailableMessage);
      }
      const target = await publicUrl(url === undefined ? defaultSignInUrl : ownerAddress(url));
      const session = sessionFor(botId);
      session.signingIn ??= signInNow(botId, session, launchSignIn, target).finally(() => {
        session.signingIn = null;
      });
      await session.signingIn;
      if (session.signIn === null) {
        throw new Error('The browser failed to open: the sign-in browser closed');
      }
    },
    async finishSignIn(botId: string): Promise<void> {
      const session = sessions.get(botId);
      await session?.signingIn?.catch(() => undefined);
      const opened = session?.signIn;
      if (session === undefined || opened === null || opened === undefined) {
        throw new Error('The browser is not signing in');
      }
      session.signIn = null;
      try {
        await opened.close();
      } finally {
        session.phase = 'closed';
      }
    },
    async forget(botId: string): Promise<void> {
      const session = sessions.get(botId);
      sessions.delete(botId);
      queues.delete(botId);
      session?.untabs?.();
      endWatch(botId);
      const opened = session?.signIn;
      if (opened) {
        session.signIn = null;
        await opened.close();
      }
      if (session?.page) {
        await session.page.close();
      }
    },
    async close(): Promise<void> {
      for (const botId of [...watches.keys()]) {
        endWatch(botId);
      }
      for (const session of sessions.values()) {
        session.untabs?.();
        session.untabs = null;
        const opened = session.signIn;
        session.signIn = null;
        if (opened) {
          await opened.close();
        }
        if (session.page) {
          await session.page.close();
        }
        session.page = null;
        session.phase = 'closed';
      }
    },
  };
}

export type BrowserDriver = ReturnType<typeof createBrowserDriver>;
