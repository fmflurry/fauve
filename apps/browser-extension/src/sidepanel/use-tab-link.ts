import type {
  ClientTab,
  GolemTabEvent,
  TabAnswer,
  TabCommandEvent,
  TabPresence,
} from '@fauve/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GatewayClient } from '../core/gateway-client';
import type { StorageArea } from '../core/session-store';
import {
  decideAsk,
  dropAsks,
  enqueueAsk,
  expireAsks,
  expiredAnswer,
  finishAsk,
  noTabAsks,
  type TabAsks,
  type TabDecision,
} from '../core/tab-approvals';
import type { TabActivity } from '../core/tab-activity';
import { createTabDispatch } from '../core/tab-dispatch';
import { presenceTabs, runTabLink, type TabLinkState } from '../core/tab-link';
import { holdEveryMs, readTabRunReply, tabHoldRequest, tabRunRequest } from '../core/tab-messages';
import { golemRunRequest, readGolemRunAnswer } from '../core/golem-messages';
import { readAllowAll, writeAllowAll } from '../core/tab-mode';
import { anyPageOrigins, grantAnyPages } from '../core/host-permissions';

const lendKey = 'lendTabs';
export const golemBrowseKey = 'golemBrowse';

async function currentTabs(): Promise<ClientTab[]> {
  const [all, [active]] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabs.query({ active: true, lastFocusedWindow: true }),
  ]);
  return presenceTabs(all, active?.id ?? null);
}

export type TabLink = {
  readonly lending: boolean;
  readonly setLending: (lending: boolean) => void;
  readonly state: TabLinkState | 'off';
  readonly allowAll: boolean;
  readonly setAllowAll: (allowAll: boolean) => void;
  readonly activity: readonly TabActivity[];
  readonly asks: TabAsks;
  readonly decide: (id: string, decision: TabDecision) => void;
  readonly golems: boolean;
  readonly golemAccess: boolean;
  readonly setGolems: (on: boolean) => Promise<boolean>;
};

export function useTabLink(client: GatewayClient, storage: StorageArea, name: string): TabLink {
  const [lending, setLendingState] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [allowAll, setAllowAllState] = useState(true);
  const allowAllRef = useRef(true);
  const [state, setState] = useState<TabLinkState | 'off'>('off');
  const [asks, setAsks] = useState<TabAsks>(noTabAsks);
  const [activity, setActivity] = useState<readonly TabActivity[]>([]);
  const asksRef = useRef(asks);
  asksRef.current = asks;
  const tabs = useRef<ClientTab[]>([]);
  const [golems, setGolemsState] = useState(false);
  const [golemAccess, setGolemAccess] = useState(false);

  useEffect(() => {
    const permissions = chrome.permissions as typeof chrome.permissions | undefined;
    const check = (): void => {
      void Promise.resolve(permissions?.contains({ origins: [...anyPageOrigins] }))
        .then((held) => setGolemAccess(held === true))
        .catch(() => setGolemAccess(false));
    };
    check();
    permissions?.onAdded?.addListener(check);
    permissions?.onRemoved?.addListener(check);
    return () => {
      permissions?.onAdded?.removeListener(check);
      permissions?.onRemoved?.removeListener(check);
    };
  }, []);

  const setGolems = useCallback(
    async (next: boolean): Promise<boolean> => {
      if (!next) {
        setGolemsState(false);
        void storage.set({ [golemBrowseKey]: false });
        return true;
      }
      const { granted } = await grantAnyPages(chrome.permissions).catch(() => ({
        granted: false,
      }));
      if (granted) {
        setGolemAccess(true);
        setGolemsState(true);
        void storage.set({ [golemBrowseKey]: true });
      }
      return granted;
    },
    [storage],
  );

  useEffect(() => {
    void Promise.all([
      storage.get(lendKey),
      readAllowAll(storage).catch(() => true),
      storage.get(golemBrowseKey).catch(() => ({})),
    ]).then(([items, all, golemItems]) => {
      setLendingState(items[lendKey] !== false);
      setGolemsState(Reflect.get(golemItems, golemBrowseKey) === true);
      allowAllRef.current = all;
      setAllowAllState(all);
      setLoaded(true);
    });
  }, [storage]);

  const setAllowAll = useCallback(
    (next: boolean) => {
      allowAllRef.current = next;
      setAllowAllState(next);
      void writeAllowAll(storage, next);
    },
    [storage],
  );

  const setLending = useCallback(
    (next: boolean) => {
      setLendingState(next);
      void storage.set({ [lendKey]: next });
    },
    [storage],
  );

  const answer = useCallback(
    (id: string, reply: TabAnswer) => {
      client.answerTabCommand(id, reply).catch(() => undefined);
    },
    [client],
  );

  const dispatch = useMemo(
    () =>
      createTabDispatch({
        allowAll: () => allowAllRef.current,
        tabs: () => currentTabs().catch(() => tabs.current),
        execute: (run) =>
          chrome.runtime
            .sendMessage(tabRunRequest(run.command, run.origin))
            .then(readTabRunReply, () => readTabRunReply(null)),
        answer,
        ask: (event, now) => setAsks((current) => enqueueAsk(current, event, now, Date.now())),
        log: setActivity,
      }),
    [answer],
  );

  const golemsOn = golems && golemAccess;
  useEffect(() => {
    if (!loaded || !lending) {
      setState('off');
      return;
    }
    const controller = new AbortController();
    const presence = async (): Promise<TabPresence> => {
      tabs.current = await currentTabs();
      return { name, tabs: tabs.current };
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void presence()
          .then((value) => client.postTabPresence(value))
          .catch(() => undefined);
      }, 1_000);
    };
    chrome.tabs.onUpdated.addListener(changed);
    chrome.tabs.onActivated.addListener(changed);
    chrome.tabs.onRemoved.addListener(changed);
    chrome.windows.onFocusChanged.addListener(changed);
    void runTabLink({
      client,
      signal: controller.signal,
      presence,
      onCommand: (event: TabCommandEvent) => {
        void dispatch.command(event, controller.signal);
      },
      ...(golemsOn
        ? {
            onGolem: (event: GolemTabEvent) => {
              void chrome.runtime
                .sendMessage(golemRunRequest(event))
                .then(readGolemRunAnswer, () => readGolemRunAnswer(null))
                .then((reply) => client.answerGolemCommand(event.id, reply))
                .catch(() => undefined);
            },
          }
        : {}),
      onState: (next) => {
        setState(next);
        if (next !== 'connected') {
          setAsks(dropAsks);
        }
      },
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(changed);
      chrome.tabs.onActivated.removeListener(changed);
      chrome.tabs.onRemoved.removeListener(changed);
      chrome.windows.onFocusChanged.removeListener(changed);
      setAsks(noTabAsks);
    };
  }, [client, dispatch, lending, loaded, name, golemsOn]);

  useEffect(() => {
    if (asks.asks.length === 0) {
      return;
    }
    const timer = setInterval(() => {
      const { state: next, expired } = expireAsks(asksRef.current, Date.now());
      if (expired.length > 0) {
        setAsks(next);
        for (const id of expired) {
          answer(id, expiredAnswer);
        }
      }
    }, 1_000);
    return () => clearInterval(timer);
  }, [asks.asks.length, answer]);

  const waiting = asks.asks.length > 0;
  useEffect(() => {
    if (!waiting) {
      return;
    }
    const hold = (): void => {
      chrome.runtime.sendMessage(tabHoldRequest()).catch(() => undefined);
    };
    hold();
    const timer = setInterval(hold, holdEveryMs);
    return () => clearInterval(timer);
  }, [waiting]);

  const decide = useCallback(
    (id: string, decision: TabDecision) => {
      const outcome = decideAsk(asksRef.current, id, decision);
      asksRef.current = outcome.state;
      setAsks(outcome.state);
      if (outcome.answer !== null) {
        answer(id, outcome.answer);
      }
      const run = outcome.run;
      if (run === null) {
        return;
      }
      void dispatch.allowed(run).then((reply) => {
        answer(id, reply.answer);
        setAsks((current) => finishAsk(current, id));
      });
    },
    [answer, dispatch],
  );

  return {
    lending,
    setLending,
    allowAll,
    setAllowAll,
    activity,
    state,
    asks,
    decide,
    golems,
    golemAccess,
    setGolems,
  };
}
