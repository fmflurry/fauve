import {
  chooseBrowserBackend,
  golemTabLimits,
  type BrowserBackend,
  type GolemTabCommand,
} from '@fauve/shared';
import {
  PageError,
  parseBrowserUrl,
  privateTargetMessage,
  type LoginFields,
} from './browser-driver.js';
import type { TabHub } from './browser-tabs.js';
import { isPrivateHost } from './private-target.js';

export type GolemPageRead = {
  readonly url: string;
  readonly title: string;
  readonly text: string;
  readonly targets?: string;
  readonly loginFields?: LoginFields;
};

export type GolemBrowser = {
  backendFor?(botId: string): BackendName;
  prepareReclaim?(botId: string): (() => void) | null;
  currentUrl(botId: string): string | null;
  navigate(
    botId: string,
    url: string,
    options?: { readonly forScreenshot?: boolean },
  ): Promise<string>;
  read(
    botId: string,
    options?: { readonly settled?: boolean; readonly forScreenshot?: boolean },
  ): Promise<GolemPageRead>;
  click(botId: string, selector: string, host?: string): Promise<void>;
  fill(
    botId: string,
    selector: string,
    text: string,
    host?: string,
    options?: { readonly secret?: boolean },
  ): Promise<void>;
  glance?(botId: string): Promise<{ readonly url: string; readonly title: string } | null>;
  screenshot?(botId: string, url: string, selector?: string): Promise<Buffer>;
  thumbnail?(botId: string): Promise<string | null>;
};

export type ExtensionBrowser = GolemBrowser & {
  connected(): boolean;
  forget(botId: string): Promise<void>;
};

export const extensionMissingMessage =
  "The agent browser is set to the host's Chrome, but no Fauve extension is connected from the host. Ask the owner to open the Fauve side panel in Chrome on the host, or to set the agent browser to Auto or Playwright in Settings.";

export const extensionTabGoneMessage =
  "Your tab in the host's Chrome is closed; open a page again with browser_open.";

export const extensionMovedMessage =
  'The page moved to another site since the owner allowed this step';

type Held = { readonly deviceId: string; url: string; title: string };

export function createExtensionBrowser(
  hub: TabHub,
  botName: (botId: string) => string,
  isPrivate: (hostname: string) => Promise<boolean> = isPrivateHost,
): ExtensionBrowser {
  const pages = new Map<string, Held>();
  const queues = new Map<string, Promise<unknown>>();
  const inTurn = <T>(botId: string, step: () => Promise<T>): Promise<T> => {
    const next = (queues.get(botId) ?? Promise.resolve()).then(step, step);
    queues.set(
      botId,
      next.catch(() => undefined),
    );
    return next;
  };

  const send = async (botId: string, deviceId: string, command: GolemTabCommand) => {
    const outcome = await hub.runGolem(
      deviceId,
      { id: botId, name: botName(botId).slice(0, golemTabLimits.botName) },
      command,
    );
    if (outcome.kind !== 'answered') {
      throw new Error(outcome.message);
    }
    const answer = outcome.answer;
    if (answer.ok) {
      const host = URL.parse(answer.page.url)?.hostname;
      if (host !== undefined && host !== '' && (await isPrivate(host))) {
        pages.delete(botId);
        throw new Error(privateTargetMessage);
      }
      const held = pages.get(botId);
      if (held !== undefined && held.deviceId === deviceId) {
        held.url = answer.page.url;
        held.title = answer.page.title;
      }
      return answer.page;
    }
    if (answer.code === 'gone') {
      pages.delete(botId);
      throw new Error(extensionTabGoneMessage);
    }
    if (answer.code === 'moved') {
      throw new Error(extensionMovedMessage);
    }
    throw new PageError(answer.error);
  };

  const heldOrThrow = (botId: string): Held => {
    const held = pages.get(botId);
    if (held === undefined) {
      throw new Error('No page is open yet; open one first');
    }
    return held;
  };

  return {
    connected: () => hub.golemBrowser() !== null,
    currentUrl: (botId) => pages.get(botId)?.url ?? null,
    glance: async (botId) => {
      const held = pages.get(botId);
      return held === undefined ? null : { url: held.url, title: held.title };
    },
    navigate: (botId, url) =>
      inTurn(botId, async () => {
        const parsed = parseBrowserUrl(url);
        if (parsed === null) {
          throw new Error('Browser URL must be http or https');
        }
        if (await isPrivate(new URL(parsed).hostname)) {
          throw new Error(privateTargetMessage);
        }
        const deviceId = hub.golemBrowser();
        if (deviceId === null) {
          throw new Error(extensionMissingMessage);
        }
        const held = pages.get(botId);
        if (held === undefined || held.deviceId !== deviceId) {
          pages.set(botId, { deviceId, url: parsed, title: '' });
        }
        await send(botId, deviceId, { kind: 'open', url: parsed });
        return parsed;
      }),
    read: (botId, options = {}) =>
      inTurn(botId, async () => {
        const held = heldOrThrow(botId);
        return send(botId, held.deviceId, { kind: 'read', settled: options.settled === true });
      }),
    click: (botId, selector, host) =>
      inTurn(botId, async () => {
        const held = heldOrThrow(botId);
        await send(botId, held.deviceId, {
          kind: 'click',
          selector,
          host: host ?? new URL(held.url).host,
        });
      }),
    fill: (botId, selector, text, host, options = {}) =>
      inTurn(botId, async () => {
        const held = heldOrThrow(botId);
        await send(botId, held.deviceId, {
          kind: 'type',
          selector,
          text,
          host: host ?? new URL(held.url).host,
          secret: options.secret === true,
        });
      }),
    forget: async (botId) => {
      const held = pages.get(botId);
      pages.delete(botId);
      queues.delete(botId);
      if (held !== undefined) {
        await hub
          .runGolem(held.deviceId, { id: botId, name: '' }, { kind: 'close' })
          .catch(() => undefined);
      }
    },
  };
}

export type BackendName = 'extension' | 'playwright';

export type GolemBrowserRouter = GolemBrowser & {
  backendFor(botId: string, opening?: boolean): BackendName;
};

export function createGolemBrowser(deps: {
  readonly playwright: GolemBrowser;
  readonly extension: ExtensionBrowser;
  readonly backend: () => BrowserBackend;
}): GolemBrowserRouter {
  const opened = new Map<string, BackendName>();
  const backendFor = (botId: string, opening = false): BackendName => {
    const setting = deps.backend();
    const chosen = chooseBrowserBackend(setting, deps.extension.connected());
    if (opening || setting !== 'auto') {
      return chosen;
    }
    return opened.get(botId) ?? chosen;
  };
  const on = (botId: string): GolemBrowser =>
    backendFor(botId) === 'extension' ? deps.extension : deps.playwright;
  return {
    backendFor,
    prepareReclaim: (botId) => {
      const backend = on(botId);
      if (!backend.prepareReclaim) {
        throw new Error('Manual control is unavailable in the Chrome extension.');
      }
      const reclaim = backend.prepareReclaim(botId);
      if (!reclaim) return null;
      return () => {
        if (on(botId) !== backend) throw new Error('The active browser changed during approval.');
        reclaim();
      };
    },
    currentUrl: (botId) => on(botId).currentUrl(botId),
    navigate: async (botId, url, options) => {
      const backend =
        options?.forScreenshot && deps.backend() === 'auto'
          ? 'playwright'
          : backendFor(botId, true);
      if (options?.forScreenshot && backend === 'extension') {
        throw new Error('Screenshots require Auto or Playwright in the Agent browser setting.');
      }
      if (backend === 'extension' && !deps.extension.connected()) {
        throw new Error(extensionMissingMessage);
      }
      const target = backend === 'extension' ? deps.extension : deps.playwright;
      const landed = await target.navigate(botId, url);
      opened.set(botId, backend);
      return landed;
    },
    read: (botId, options) => on(botId).read(botId, options),
    click: (botId, selector, host) => on(botId).click(botId, selector, host),
    fill: (botId, selector, text, host, options) =>
      on(botId).fill(botId, selector, text, host, options),
    glance: async (botId) => {
      const backend = on(botId);
      if (backend.glance !== undefined) {
        return backend.glance(botId);
      }
      const url = backend.currentUrl(botId);
      return url === null ? null : { url, title: '' };
    },
    screenshot: async (botId, url, selector) => {
      const backend = on(botId);
      if (!backend.screenshot) {
        throw new Error(
          "Cannot capture a background tab in the host's Chrome. Use browser_open with forScreenshot set to true in Auto or Playwright mode.",
        );
      }
      return backend.screenshot(botId, url, selector);
    },
    thumbnail: async (botId) => (await on(botId).thumbnail?.(botId)) ?? null,
  };
}
