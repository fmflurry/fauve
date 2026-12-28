import {
  tabApprovalMs,
  tabCommandSummary,
  tabOwnerDeniedError,
  type ClientTab,
  type TabAnswer,
  type TabCommand,
  type TabCommandEvent,
} from '@fauve/shared';

export type TabAsk = {
  readonly id: string;
  readonly botName: string;
  readonly summary: string;
  readonly where: string | null;
  readonly event: TabCommandEvent;
  readonly run: TabRun;
  readonly expiresAt: number;
};

export type TabRun = {
  readonly command: TabCommand;
  readonly origin: string | null;
};

export type TabAsks = {
  readonly asks: readonly TabAsk[];
  readonly running: string | null;
};

export const noTabAsks: TabAsks = { asks: [], running: null };

export type TabDecision = 'allow' | 'deny';

export const deniedAnswer: TabAnswer = {
  ok: false,
  code: 'denied',
  error: tabOwnerDeniedError,
};

export const tabChangedError =
  'The tab moved to another site since it was shown or read, so nothing ran. Read the tab again before you try once more.';

export const expiredAnswer: TabAnswer = {
  ok: false,
  code: 'timeout',
  error: 'The owner did not answer in time.',
};

export function webOrigin(url: string): string | null {
  if (!URL.canParse(url)) {
    return null;
  }
  const parsed = new URL(url);
  return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null;
}

export function freezeTab(
  command: TabCommand,
  tabs: readonly ClientTab[],
): { readonly where: string | null; readonly run: TabRun } {
  if (command.kind === 'open') {
    return { where: null, run: { command, origin: null } };
  }
  const wanted = command.tabId;
  const tab =
    wanted === undefined
      ? tabs.find((entry) => entry.active)
      : tabs.find((entry) => entry.id === wanted);
  if (tab === undefined) {
    return {
      where: wanted === undefined ? 'the active tab' : `tab ${wanted}`,
      run: { command, origin: null },
    };
  }
  return {
    where: tab.title.length > 0 ? `${tab.title} — ${tab.url}` : tab.url,
    run: { command: { ...command, tabId: tab.id }, origin: webOrigin(tab.url) },
  };
}

export function enqueueAsk(
  state: TabAsks,
  event: TabCommandEvent,
  tabs: readonly ClientTab[],
  now: number,
): TabAsks {
  if (state.asks.some((ask) => ask.id === event.id)) {
    return state;
  }
  return {
    ...state,
    asks: [
      ...state.asks,
      {
        id: event.id,
        botName: event.botName,
        summary: tabCommandSummary(event.command),
        ...freezeTab(event.command, tabs),
        event,
        expiresAt: now + tabApprovalMs,
      },
    ],
  };
}

export function decideAsk(
  state: TabAsks,
  id: string,
  decision: TabDecision,
): {
  readonly state: TabAsks;
  readonly run: TabRun | null;
  readonly answer: TabAnswer | null;
} {
  const ask = state.asks.find((entry) => entry.id === id);
  if (ask === undefined || state.running === id) {
    return { state, run: null, answer: null };
  }
  if (decision === 'deny') {
    return {
      state: { ...state, asks: state.asks.filter((entry) => entry.id !== id) },
      run: null,
      answer: deniedAnswer,
    };
  }
  if (state.running !== null) {
    return { state, run: null, answer: null };
  }
  return { state: { ...state, running: id }, run: ask.run, answer: null };
}

export function finishAsk(state: TabAsks, id: string): TabAsks {
  return {
    asks: state.asks.filter((entry) => entry.id !== id),
    running: state.running === id ? null : state.running,
  };
}

export function expireAsks(
  state: TabAsks,
  now: number,
): { readonly state: TabAsks; readonly expired: readonly string[] } {
  const expired = state.asks
    .filter((ask) => ask.expiresAt <= now && ask.id !== state.running)
    .map((ask) => ask.id);
  if (expired.length === 0) {
    return { state, expired };
  }
  return {
    state: { ...state, asks: state.asks.filter((ask) => !expired.includes(ask.id)) },
    expired,
  };
}

export function dropAsks(state: TabAsks): TabAsks {
  return state.running === null
    ? noTabAsks
    : { asks: state.asks.filter((ask) => ask.id === state.running), running: state.running };
}
