import { randomUUID } from 'node:crypto';
import type {
  ComputerAction,
  ComputerCommand,
  ComputerRegistration,
  ComputerView,
} from '@fauve/shared';

export const computerOnlineMs = 60_000;
const forgetMs = 24 * 60 * 60 * 1000;
const maxQueued = 5;
const defaultAnswerMs = 45_000;

export type ComputerOutcome =
  | {
      readonly kind: 'done';
      readonly ok: boolean;
      readonly message: string;
      readonly screenshot: Buffer | null;
    }
  | { readonly kind: 'unavailable'; readonly message: string }
  | { readonly kind: 'timeout'; readonly message: string };

export type ComputerAnswer = {
  readonly ok: boolean;
  readonly message: string;
  readonly screenshot: Buffer | null;
};

export type ComputerHub = {
  register(
    id: string,
    deviceId: string,
    isHost: boolean,
    registration: ComputerRegistration,
    senderId?: string,
  ): 'ok' | 'taken';
  access(id: string, deviceId: string, isHost: boolean): 'ok' | 'missing' | 'forbidden';
  list(): ComputerView[];
  deviceOf(id: string): string | null;
  registeredBy(senderId: string): ComputerView[];
  find(ref: string): ComputerView | string;
  poll(id: string, waitMs: number, signal?: AbortSignal): Promise<ComputerCommand[]>;
  run(id: string, action: ComputerAction, by?: string): Promise<ComputerOutcome>;
  cancel(by: string, message: string): number;
  complete(id: string, commandId: string, answer: ComputerAnswer): boolean;
  remove(id: string): boolean;
};

type Waiting = {
  readonly command: ComputerCommand;
  readonly by: string | undefined;
  readonly settle: (outcome: ComputerOutcome) => void;
  readonly timer: NodeJS.Timeout;
};

type Entry = {
  readonly id: string;
  readonly deviceId: string;
  senderId: string;
  registration: ComputerRegistration;
  lastSeenAt: Date;
  readonly queue: ComputerCommand[];
  readonly waiting: Map<string, Waiting>;
  readonly polls: Set<(commands: ComputerCommand[]) => void>;
};

export function createComputerHub(
  options: { now?: () => Date; ids?: () => string; answerMs?: number } = {},
): ComputerHub {
  const now = options.now ?? (() => new Date());
  const ids = options.ids ?? randomUUID;
  const answerMs = options.answerMs ?? defaultAnswerMs;
  const entries = new Map<string, Entry>();

  const online = (entry: Entry): boolean =>
    entry.polls.size > 0 || now().getTime() - entry.lastSeenAt.getTime() < computerOnlineMs;

  const view = (entry: Entry): ComputerView => ({
    id: entry.id,
    name: entry.registration.name,
    platform: entry.registration.platform,
    supported: entry.registration.supported,
    enabled: entry.registration.enabled,
    online: online(entry),
    permissions: entry.registration.permissions,
    screen: entry.registration.screen,
    lastSeenAt: entry.lastSeenAt.toISOString(),
  });

  const refusal = (entry: Entry): string | null => {
    const name = entry.registration.name;
    if (!entry.registration.supported) {
      return `${name} cannot be controlled: computer use needs Fauve on macOS.`;
    }
    if (!entry.registration.enabled) {
      return `Computer use is turned off on ${name}.`;
    }
    if (!online(entry)) {
      return `${name} is offline. Open Fauve on it, then try again.`;
    }
    return null;
  };

  const failAll = (entry: Entry, message: string): void => {
    entry.queue.splice(0);
    for (const waiting of [...entry.waiting.values()]) {
      waiting.settle({ kind: 'unavailable', message });
    }
  };

  const forget = (): void => {
    const cutoff = now().getTime() - forgetMs;
    for (const entry of entries.values()) {
      if (entry.polls.size === 0 && entry.lastSeenAt.getTime() < cutoff) {
        failAll(entry, `${entry.registration.name} is offline.`);
        entries.delete(entry.id);
      }
    }
  };

  return {
    register(id, deviceId, isHost, registration, senderId = deviceId) {
      const known = entries.get(id);
      if (known !== undefined && known.deviceId !== deviceId && !isHost) {
        return 'taken';
      }
      if (known === undefined || known.deviceId !== deviceId) {
        if (known !== undefined) {
          failAll(known, `${known.registration.name} registered again.`);
          for (const poll of [...known.polls]) {
            poll([]);
          }
        }
        entries.set(id, {
          id,
          deviceId,
          senderId,
          registration,
          lastSeenAt: now(),
          queue: [],
          waiting: new Map(),
          polls: new Set(),
        });
        return 'ok';
      }
      known.registration = registration;
      known.senderId = senderId;
      known.lastSeenAt = now();
      const refused = refusal(known);
      if (refused !== null) {
        failAll(known, refused);
      }
      return 'ok';
    },

    access(id, deviceId, isHost) {
      const entry = entries.get(id);
      if (entry === undefined) {
        return 'missing';
      }
      return isHost || entry.deviceId === deviceId ? 'ok' : 'forbidden';
    },

    registeredBy(senderId) {
      forget();
      return [...entries.values()]
        .filter((entry) => entry.senderId === senderId)
        .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
        .map(view);
    },

    deviceOf(id) {
      forget();
      return entries.get(id)?.deviceId ?? null;
    },

    list() {
      forget();
      return [...entries.values()]
        .map(view)
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    },

    find(ref) {
      forget();
      const wanted = ref.trim();
      const byId = entries.get(wanted);
      if (byId !== undefined) {
        return view(byId);
      }
      const named = [...entries.values()].filter(
        (entry) => entry.registration.name.toLowerCase() === wanted.toLowerCase(),
      );
      const shown = wanted.length > 60 ? `${wanted.slice(0, 59)}…` : wanted;
      if (named.length > 1) {
        return `More than one computer is named ${shown}; use its id.`;
      }
      const found = named[0];
      return found === undefined ? `No computer is named ${shown}.` : view(found);
    },

    poll(id, waitMs, signal) {
      const entry = entries.get(id);
      if (entry === undefined) {
        return Promise.resolve([]);
      }
      entry.lastSeenAt = now();
      if (entry.queue.length > 0) {
        return Promise.resolve(entry.queue.splice(0));
      }
      return new Promise((resolve) => {
        let timer: NodeJS.Timeout | null = null;
        const finish = (commands: ComputerCommand[]): void => {
          entry.polls.delete(finish);
          if (timer !== null) {
            clearTimeout(timer);
          }
          signal?.removeEventListener('abort', onAbort);
          entry.lastSeenAt = now();
          resolve(commands);
        };
        const onAbort = (): void => finish([]);
        if (signal?.aborted === true) {
          finish([]);
          return;
        }
        entry.polls.add(finish);
        timer = setTimeout(() => finish([]), waitMs);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    },

    run(id, action, by) {
      const entry = entries.get(id);
      if (entry === undefined) {
        return Promise.resolve({ kind: 'unavailable', message: 'That computer is not known.' });
      }
      const refused = refusal(entry);
      if (refused !== null) {
        return Promise.resolve({ kind: 'unavailable', message: refused });
      }
      if (entry.waiting.size >= maxQueued) {
        return Promise.resolve({
          kind: 'unavailable',
          message: `${entry.registration.name} is busy with other actions; try again in a moment.`,
        });
      }
      const command: ComputerCommand = { id: ids(), action };
      return new Promise<ComputerOutcome>((resolve) => {
        const settle = (outcome: ComputerOutcome): void => {
          const waiting = entry.waiting.get(command.id);
          if (waiting === undefined) {
            return;
          }
          clearTimeout(waiting.timer);
          entry.waiting.delete(command.id);
          const queued = entry.queue.indexOf(command);
          if (queued !== -1) {
            entry.queue.splice(queued, 1);
          }
          resolve(outcome);
        };
        const timer = setTimeout(
          () =>
            settle({
              kind: 'timeout',
              message: `${entry.registration.name} did not answer in time.`,
            }),
          answerMs,
        );
        entry.waiting.set(command.id, { command, by, settle, timer });
        const poll = [...entry.polls].at(-1);
        if (poll === undefined) {
          entry.queue.push(command);
        } else {
          poll([command]);
        }
      });
    },

    complete(id, commandId, answer) {
      const waiting = entries.get(id)?.waiting.get(commandId);
      if (waiting === undefined) {
        return false;
      }
      waiting.settle({ kind: 'done', ...answer });
      return true;
    },

    cancel(by, message) {
      let ended = 0;
      for (const entry of entries.values()) {
        for (const waiting of [...entry.waiting.values()]) {
          if (waiting.by === by) {
            waiting.settle({ kind: 'unavailable', message });
            ended += 1;
          }
        }
      }
      return ended;
    },

    remove(id) {
      const entry = entries.get(id);
      if (entry === undefined) {
        return false;
      }
      failAll(entry, `Computer use is turned off on ${entry.registration.name}.`);
      for (const poll of [...entry.polls]) {
        poll([]);
      }
      entries.delete(id);
      return true;
    },
  };
}
