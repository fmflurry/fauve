import { randomUUID } from 'node:crypto';
import {
  golemTabCommandTimeoutMs,
  tabCommandTimeoutMs,
  type ClientTab,
  type GolemTabAnswer,
  type GolemTabCommand,
  type GolemTabEvent,
  type TabAnswer,
  type TabBrowserView,
  type TabCommand,
  type TabCommandEvent,
  type TabPresence,
  tabPilotId,
} from '@fauve/shared';

export const tabPilotOnlyMessage =
  "Only Tab Pilot may use the owner's Chrome. Ask the owner to talk to Tab Pilot in the Fauve side panel.";

const maxWaiting = 3;

export type TabOutcome =
  | { readonly kind: 'answered'; readonly answer: TabAnswer }
  | { readonly kind: 'unavailable'; readonly message: string }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'timeout'; readonly message: string };

export type TabStream = {
  readonly send: (event: TabCommandEvent | GolemTabEvent) => void;
};

export type GolemTabOutcome =
  | { readonly kind: 'answered'; readonly answer: GolemTabAnswer }
  | { readonly kind: 'unavailable'; readonly message: string }
  | { readonly kind: 'timeout'; readonly message: string };

export type TabStreamOptions = { readonly golems?: boolean };

export type TabHub = {
  connect(
    deviceId: string,
    name: string,
    stream: TabStream,
    options?: TabStreamOptions,
  ): () => void;
  presence(deviceId: string, presence: TabPresence): boolean;
  list(): TabBrowserView[];
  find(ref: string | undefined): TabBrowserView | string;
  run(
    deviceId: string,
    bot: { readonly id: string; readonly name: string },
    command: TabCommand,
  ): Promise<TabOutcome>;
  complete(deviceId: string, commandId: string, answer: TabAnswer): boolean;
  golemBrowser(): string | null;
  runGolem(
    deviceId: string,
    bot: { readonly id: string; readonly name: string },
    command: GolemTabCommand,
  ): Promise<GolemTabOutcome>;
  completeGolem(deviceId: string, commandId: string, answer: GolemTabAnswer): boolean;
};

type GolemWaiting = {
  readonly settle: (outcome: GolemTabOutcome) => void;
};

type Waiting = {
  readonly settle: (outcome: TabOutcome) => void;
};

type Entry = {
  readonly deviceId: string;
  name: string;
  tabs: ClientTab[];
  readonly streams: TabStream[];
  readonly waiting: Map<string, Waiting>;
  readonly golemStreams: TabStream[];
  readonly golemWaiting: Map<string, GolemWaiting>;
  golemSince: number;
};

export function createTabHub(
  options: { ids?: () => string; answerMs?: number; golemAnswerMs?: number } = {},
): TabHub {
  const ids = options.ids ?? randomUUID;
  const answerMs = options.answerMs ?? tabCommandTimeoutMs;
  const golemAnswerMs = options.golemAnswerMs ?? golemTabCommandTimeoutMs;
  const entries = new Map<string, Entry>();
  let golemOpenings = 0;

  const view = (entry: Entry): TabBrowserView => ({
    id: entry.deviceId,
    name: entry.name,
    tabs: entry.tabs.map((tab) => ({ ...tab })),
  });

  const failAll = (entry: Entry, message: string): void => {
    for (const waiting of [...entry.waiting.values()]) {
      waiting.settle({ kind: 'unavailable', message });
    }
  };

  const failGolems = (entry: Entry, message: string): void => {
    for (const waiting of [...entry.golemWaiting.values()]) {
      waiting.settle({ kind: 'unavailable', message });
    }
  };

  return {
    connect(deviceId, name, stream, streamOptions = {}) {
      let entry = entries.get(deviceId);
      if (entry === undefined) {
        entry = {
          deviceId,
          name,
          tabs: [],
          streams: [],
          waiting: new Map(),
          golemStreams: [],
          golemWaiting: new Map(),
          golemSince: 0,
        };
        entries.set(deviceId, entry);
      }
      entry.name = name;
      entry.streams.push(stream);
      if (streamOptions.golems === true) {
        entry.golemStreams.push(stream);
        golemOpenings += 1;
        entry.golemSince = golemOpenings;
      }
      const held = entry;
      return () => {
        const index = held.streams.indexOf(stream);
        if (index !== -1) {
          held.streams.splice(index, 1);
        }
        const golemIndex = held.golemStreams.indexOf(stream);
        if (golemIndex !== -1) {
          held.golemStreams.splice(golemIndex, 1);
          if (held.golemStreams.length === 0) {
            failGolems(held, `The Fauve side panel in ${held.name} closed.`);
          }
        }
        if (held.streams.length === 0) {
          failAll(held, `The Fauve side panel in ${held.name} closed.`);
          if (entries.get(deviceId) === held) {
            entries.delete(deviceId);
          }
        }
      };
    },

    presence(deviceId, presence) {
      const entry = entries.get(deviceId);
      if (entry === undefined) {
        return false;
      }
      entry.name = presence.name;
      entry.tabs = presence.tabs.map((tab) => ({ ...tab }));
      return true;
    },

    list() {
      return [...entries.values()]
        .map(view)
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    },

    find(ref) {
      const all = [...entries.values()];
      const wanted = ref?.trim() ?? '';
      if (wanted.length === 0) {
        if (all.length === 1 && all[0] !== undefined) {
          return view(all[0]);
        }
        return all.length === 0
          ? 'No browser is connected. The owner opens the Fauve side panel in Chrome to lend a tab.'
          : 'More than one browser is connected; name one with browser (see tab_list).';
      }
      const byId = entries.get(wanted);
      if (byId !== undefined) {
        return view(byId);
      }
      const named = all.filter((entry) => entry.name.toLowerCase() === wanted.toLowerCase());
      const shown = wanted.length > 60 ? `${wanted.slice(0, 59)}…` : wanted;
      if (named.length > 1) {
        return `More than one browser is named ${shown}; use its id.`;
      }
      const found = named[0];
      return found === undefined ? `No connected browser is named ${shown}.` : view(found);
    },

    run(deviceId, bot, command) {
      if (bot.id !== tabPilotId) {
        return Promise.resolve({ kind: 'refused', message: tabPilotOnlyMessage });
      }
      const entry = entries.get(deviceId);
      const stream = entry?.streams.at(-1);
      if (entry === undefined || stream === undefined) {
        return Promise.resolve({
          kind: 'unavailable',
          message: 'That browser is not connected: its Fauve side panel is closed.',
        });
      }
      if (entry.waiting.size >= maxWaiting) {
        return Promise.resolve({
          kind: 'unavailable',
          message: `${entry.name} still has ${maxWaiting} actions waiting or running; wait for them first.`,
        });
      }
      const id = ids();
      return new Promise<TabOutcome>((resolve) => {
        const timer = setTimeout(
          () =>
            settle({
              kind: 'timeout',
              message: `${entry.name} did not answer in ${Math.round(answerMs / 1000)} s: the tab did not finish, or the owner did not answer its card. The action may still have happened: read the page before you try again.`,
            }),
          answerMs,
        );
        const settle = (outcome: TabOutcome): void => {
          if (!entry.waiting.has(id)) {
            return;
          }
          clearTimeout(timer);
          entry.waiting.delete(id);
          resolve(outcome);
        };
        entry.waiting.set(id, { settle });
        try {
          stream.send({ type: 'tab.command', id, botId: bot.id, botName: bot.name, command });
        } catch {
          settle({ kind: 'unavailable', message: `${entry.name} could not be reached.` });
        }
      });
    },

    complete(deviceId, commandId, answer) {
      const waiting = entries.get(deviceId)?.waiting.get(commandId);
      if (waiting === undefined) {
        return false;
      }
      waiting.settle({ kind: 'answered', answer });
      return true;
    },

    golemBrowser() {
      let best: Entry | null = null;
      for (const entry of entries.values()) {
        if (
          entry.golemStreams.length > 0 &&
          (best === null || entry.golemSince > best.golemSince)
        ) {
          best = entry;
        }
      }
      return best?.deviceId ?? null;
    },

    runGolem(deviceId, bot, command) {
      const entry = entries.get(deviceId);
      const stream = entry?.golemStreams.at(-1);
      if (entry === undefined || stream === undefined) {
        return Promise.resolve({
          kind: 'unavailable',
          message: "The host's Chrome is not connected: its Fauve side panel is closed.",
        });
      }
      const id = ids();
      return new Promise<GolemTabOutcome>((resolve) => {
        const timer = setTimeout(
          () =>
            settle({
              kind: 'timeout',
              message: `The golem's tab in ${entry.name} did not answer in ${Math.round(golemAnswerMs / 1000)} s. The action may still have happened: read the page before you try again.`,
            }),
          golemAnswerMs,
        );
        const settle = (outcome: GolemTabOutcome): void => {
          if (!entry.golemWaiting.has(id)) {
            return;
          }
          clearTimeout(timer);
          entry.golemWaiting.delete(id);
          resolve(outcome);
        };
        entry.golemWaiting.set(id, { settle });
        try {
          stream.send({ type: 'golem.command', id, botId: bot.id, botName: bot.name, command });
        } catch {
          settle({ kind: 'unavailable', message: `${entry.name} could not be reached.` });
        }
      });
    },

    completeGolem(deviceId, commandId, answer) {
      const waiting = entries.get(deviceId)?.golemWaiting.get(commandId);
      if (waiting === undefined) {
        return false;
      }
      waiting.settle({ kind: 'answered', answer });
      return true;
    },
  };
}
