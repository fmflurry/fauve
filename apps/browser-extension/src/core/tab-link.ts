import {
  presenceUrl,
  tabLimits,
  type ClientTab,
  type GolemTabEvent,
  type TabAnswer,
  type TabCommandEvent,
  type TabPresence,
} from '@fauve/shared';
import { GatewayError } from './gateway-client';

export type TabLinkState = 'connecting' | 'connected' | 'offline';

export type TabLinkClient = {
  openTabStream(
    signal: AbortSignal,
    onCommand: (event: TabCommandEvent) => void,
    onUnknown: (id: string) => void,
    onOpen: () => void,
    onGolem?: (event: GolemTabEvent) => void,
  ): Promise<void>;
  postTabPresence(presence: TabPresence): Promise<void>;
  answerTabCommand(commandId: string, answer: TabAnswer): Promise<void>;
};

export type TabLinkOptions = {
  readonly client: TabLinkClient;
  readonly signal: AbortSignal;
  readonly presence: () => Promise<TabPresence>;
  readonly onCommand: (event: TabCommandEvent) => void;
  readonly onGolem?: (event: GolemTabEvent) => void;
  readonly onState: (state: TabLinkState) => void;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export const unknownCommandAnswer: TabAnswer = {
  ok: false,
  code: 'failed',
  error: 'This version of the Fauve extension cannot run that command. Update it.',
};

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

export function retryDelayMs(attempt: number): number {
  return Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5));
}

export async function runTabLink(options: TabLinkOptions): Promise<void> {
  const sleep = options.sleep ?? abortableSleep;
  let attempt = 0;
  while (!options.signal.aborted) {
    options.onState('connecting');
    try {
      await options.client.openTabStream(
        options.signal,
        options.onCommand,
        (id) =>
          void options.client.answerTabCommand(id, unknownCommandAnswer).catch(() => undefined),
        () => {
          attempt = 0;
          options.onState('connected');
          void options
            .presence()
            .then((presence) => options.client.postTabPresence(presence))
            .catch(() => undefined);
        },
        options.onGolem,
      );
    } catch (error) {
      if (error instanceof GatewayError && error.status === 401) {
        options.onState('offline');
        return;
      }
    }
    if (options.signal.aborted) {
      return;
    }
    options.onState('offline');
    await sleep(retryDelayMs(attempt), options.signal);
    attempt += 1;
  }
}

export function presenceTabs(
  tabs: readonly chrome.tabs.Tab[],
  activeId: number | null,
): ClientTab[] {
  return tabs
    .flatMap((tab): ClientTab[] => {
      const url = presenceUrl(tab.url ?? '');
      if (tab.id === undefined || tab.id < 0 || url.length === 0) {
        return [];
      }
      return [
        {
          id: String(tab.id),
          url,
          title: (tab.title ?? '').slice(0, tabLimits.title),
          active: tab.id === activeId,
        },
      ];
    })
    .sort((a, b) => Number(b.active) - Number(a.active))
    .slice(0, tabLimits.tabs);
}
