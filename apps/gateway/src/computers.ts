import { randomUUID } from 'node:crypto';
import { computerTiming } from './computer-timing.js';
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
  reserve(id: string): ComputerLease | undefined;
  startLive(id: string): () => void;
  pending(id: string, commandId: string): boolean;
  run(
    id: string,
    action: ComputerAction,
    by?: string,
    options?: {
      lease?: ComputerLease;
      lifetime?: AbortSignal;
      capture?: ComputerCommand['capture'];
      expectedScreen?: ComputerCommand['expectedScreen'];
      sequence?: ComputerCommand['sequence'];
    },
  ): Promise<ComputerOutcome>;
  cancel(by: string, message: string): number;
  complete(id: string, commandId: string, answer: ComputerAnswer): boolean;
  remove(id: string): boolean;
};

export type ComputerLease = { valid(): boolean; signal: AbortSignal; release(): void };

type Waiting = {
  readonly start: number;
  readonly command: ComputerCommand;
  readonly by: string | undefined;
  readonly settle: (outcome: ComputerOutcome) => void;
  readonly timer: NodeJS.Timeout;
};

type Entry = {
  lease?: ComputerLease;
  live?: boolean;
  releasing?: Promise<ComputerOutcome>;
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
    entry.lease?.release();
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
      const previous = known.registration.screen;
      if (
        previous?.width !== registration.screen?.width ||
        previous?.height !== registration.screen?.height
      )
        known.lease?.release();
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
        const commands = entry.queue.splice(0, 1);
        const command = commands[0]!;
        computerTiming(command.action.kind, 'queue', entry.waiting.get(command.id)!.start);
        return Promise.resolve(commands);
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

    startLive(id) {
      const entry = entries.get(id);
      if (!entry) return () => undefined;
      entry.live = true;
      entry.lease?.release();
      return () => {
        entry.live = false;
      };
    },

    reserve(id) {
      const entry = entries.get(id);
      if (!entry || entry.live || entry.lease || entry.waiting.size || refusal(entry))
        return undefined;
      const controller = new AbortController();
      const lease: ComputerLease = {
        signal: controller.signal,
        valid: () => entry.lease === lease && entries.get(id) === entry && !refusal(entry),
        release: () => {
          if (entry.lease === lease) delete entry.lease;
          controller.abort();
        },
      };
      entry.lease = lease;
      return lease;
    },

    pending(id, commandId) {
      return entries.get(id)?.waiting.has(commandId) === true;
    },

    run(id, action, by, options) {
      const start = performance.now();
      const entry = entries.get(id);
      if (entry === undefined) {
        return Promise.resolve({ kind: 'unavailable', message: 'That computer is not known.' });
      }
      const refused = refusal(entry);
      if (refused !== null) {
        return Promise.resolve({ kind: 'unavailable', message: refused });
      }
      if (options?.lifetime?.aborted)
        return Promise.resolve({ kind: 'unavailable', message: 'The turn ended.' });
      if (action.kind === 'release') {
        entry.lease?.release();
        if (entry.releasing) return entry.releasing;
      } else if (entry.waiting.size >= maxQueued || entry.lease !== options?.lease) {
        return Promise.resolve({
          kind: 'unavailable',
          message: `${entry.registration.name} is busy with other actions; try again in a moment.`,
        });
      }
      const command: ComputerCommand = { id: ids(), action };
      if (options?.capture !== undefined) command.capture = options.capture;
      if (options?.expectedScreen) command.expectedScreen = options.expectedScreen;
      if (options?.sequence) command.sequence = options.sequence;
      const outcome = new Promise<ComputerOutcome>((resolve) => {
        const settle = (outcome: ComputerOutcome): void => {
          const waiting = entry.waiting.get(command.id);
          if (waiting === undefined) {
            return;
          }
          clearTimeout(waiting.timer);
          options?.lifetime?.removeEventListener('abort', expired);
          options?.lease?.signal.removeEventListener('abort', expired);
          computerTiming(
            action.kind,
            'command',
            start,
            outcome.kind === 'done' ? outcome.screenshot?.length : undefined,
          );
          entry.waiting.delete(command.id);
          const queued = entry.queue.indexOf(command);
          if (queued !== -1) {
            entry.queue.splice(queued, 1);
          }
          resolve(outcome);
        };
        const expired = () => settle({ kind: 'unavailable', message: 'The turn ended.' });
        options?.lifetime?.addEventListener('abort', expired, { once: true });
        options?.lease?.signal.addEventListener('abort', expired, { once: true });
        const timer = setTimeout(
          () =>
            settle({
              kind: 'timeout',
              message: `${entry.registration.name} did not answer in time.`,
            }),
          answerMs,
        );
        entry.waiting.set(command.id, { start, command, by, settle, timer });
        const poll = [...entry.polls].at(-1);
        if (poll === undefined) {
          if (action.kind === 'release') entry.queue.unshift(command);
          else entry.queue.push(command);
        } else {
          computerTiming(action.kind, 'queue', start);
          poll([command]);
        }
      });
      if (action.kind === 'release') {
        entry.releasing = outcome;
        void outcome.then(() => {
          delete entry.releasing;
        });
      }
      return outcome;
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
