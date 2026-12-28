import { randomUUID } from 'node:crypto';
import type { ComputerControl } from '@fauve/shared';
import type { ComputerHub } from './computers.js';
import type { ComputerControlAudit } from './store.js';

export const computerControlStoppedMessage =
  'machine control stopped by the owner: no fauve-computer tool runs again until the owner sends a new message.';

export type ComputerControlStore = {
  appendComputerControlAudit(event: ComputerControlAudit): ComputerControlAudit;
  computerControlStopped(botId: string): boolean;
};

export type ComputerControlListener = (botId: string, control: ComputerControl) => void;

export type StopOutcome = {
  readonly control: ComputerControl;
  readonly stopped: boolean;
  readonly cancelled: number;
  readonly released: readonly string[];
};

export type ComputerControls = {
  begin(botId: string, turn: string, computer: { id: string; name: string }): boolean;
  end(botId: string, turn: string): void;
  stopped(botId: string): boolean;
  signal(botId: string): AbortSignal;
  stop(botId: string, by: string): StopOutcome;
  allow(botId: string): boolean;
  view(botId: string): ComputerControl;
  list(): { botId: string; control: ComputerControl }[];
  onChange(listener: ComputerControlListener): () => void;
};

type Active = {
  readonly turns: Map<string, { id: string; name: string }>;
  readonly used: Map<string, string>;
  last: { id: string; name: string } | null;
  controller: AbortController;
};

export function createComputerControls(options: {
  readonly hub: ComputerHub;
  readonly store?: ComputerControlStore;
  readonly now?: () => Date;
  readonly ids?: () => string;
  readonly log?: (line: string) => void;
}): ComputerControls {
  const now = options.now ?? (() => new Date());
  const ids = options.ids ?? randomUUID;
  const golems = new Map<string, Active>();
  const stoppedHere = new Set<string>();
  const listeners = new Set<ComputerControlListener>();

  const entry = (botId: string): Active => {
    let found = golems.get(botId);
    if (found === undefined) {
      found = { turns: new Map(), used: new Map(), last: null, controller: new AbortController() };
      golems.set(botId, found);
    }
    return found;
  };

  const isStopped = (botId: string): boolean => {
    if (stoppedHere.has(botId)) {
      return true;
    }
    try {
      return options.store?.computerControlStopped(botId) ?? false;
    } catch {
      return false;
    }
  };

  const view = (botId: string): ComputerControl => {
    const found = golems.get(botId);
    const stopped = isStopped(botId);
    return {
      computer: found?.last ?? null,
      active: !stopped && found !== undefined && found.turns.size > 0,
      stopped,
    };
  };

  const tell = (botId: string): void => {
    const control = view(botId);
    for (const listener of [...listeners]) {
      try {
        listener(botId, control);
      } catch {
        // One listener never keeps the others from hearing.
      }
    }
  };

  const record = (event: Omit<ComputerControlAudit, 'id' | 'createdAt'>): void => {
    try {
      options.store?.appendComputerControlAudit({
        ...event,
        id: ids(),
        createdAt: now().toISOString(),
      });
    } catch (error) {
      options.log?.(`computer control: bot=${event.botId} audit failed: ${String(error)}`);
    }
  };

  return {
    begin(botId, turn, computer) {
      if (isStopped(botId)) {
        return false;
      }
      const found = entry(botId);
      const first = found.turns.get(turn)?.id !== computer.id || found.last?.id !== computer.id;
      found.turns.set(turn, computer);
      found.used.set(computer.id, computer.name);
      found.last = computer;
      if (first) {
        tell(botId);
      }
      return true;
    },

    end(botId, turn) {
      const found = golems.get(botId);
      if (found === undefined || !found.turns.delete(turn)) {
        return;
      }
      if (found.turns.size === 0 && !isStopped(botId)) {
        golems.delete(botId);
      }
      tell(botId);
    },

    stopped: isStopped,

    signal(botId) {
      return entry(botId).controller.signal;
    },

    stop(botId, by) {
      const found = entry(botId);
      if (isStopped(botId)) {
        return { control: view(botId), stopped: false, cancelled: 0, released: [] };
      }
      stoppedHere.add(botId);
      found.controller.abort(computerControlStoppedMessage);
      const cancelled = options.hub.cancel(botId, computerControlStoppedMessage);
      const released = [...found.used.keys()];
      for (const computerId of released) {
        void options.hub
          .run(computerId, { kind: 'release' })
          .then((outcome) => {
            if (outcome.kind !== 'done' || !outcome.ok) {
              options.log?.(`computer control: bot=${botId} release on ${computerId} failed`);
            }
          })
          .catch(() => undefined);
      }
      record({
        botId,
        kind: 'stopped',
        computerId: found.last?.id ?? null,
        computerName: found.last?.name ?? null,
        detail: `Stopped by device ${by}; ${cancelled} pending action(s) cancelled; release sent to ${released.length} computer(s).`,
      });
      options.log?.(
        `computer control: bot=${botId} stopped by the owner, ${cancelled} pending cancelled`,
      );
      tell(botId);
      return { control: view(botId), stopped: true, cancelled, released };
    },

    allow(botId) {
      if (!isStopped(botId)) {
        return false;
      }
      stoppedHere.delete(botId);
      const found = golems.get(botId);
      record({
        botId,
        kind: 'allowed',
        computerId: found?.last?.id ?? null,
        computerName: found?.last?.name ?? null,
        detail: 'Allowed again by a new owner message.',
      });
      if (found !== undefined) {
        found.controller = new AbortController();
        found.used.clear();
        if (found.turns.size === 0) {
          golems.delete(botId);
        }
      }
      tell(botId);
      return true;
    },

    view,

    list() {
      return [...golems.keys()].map((botId) => ({ botId, control: view(botId) }));
    },

    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
