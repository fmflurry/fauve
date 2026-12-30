import { Worker } from 'node:worker_threads';
import type { SearchResult } from '@fauve/shared';
import type { Found, FoundRow, MessageLookup } from './look-back.js';
import type { BotStore } from './store.js';
import { workerFile } from './worker-file.js';

export type ChatIndexWorker = Pick<Worker, 'postMessage' | 'ref' | 'unref' | 'once'>;

export type ChatIndexOptions = {
  readonly createWorker?: () => ChatIndexWorker;
  readonly initialBackoffMs?: number;
  readonly maxBackoffMs?: number;
  readonly stableMs?: number;
  readonly maxRestarts?: number;
};

/** Wake on committed bot changes, with no polling while the gateway is idle. */
export function startChatIndex(
  dbPath: string,
  store: Pick<BotStore, 'onBotChange'>,
  note: (line: string) => void,
  options: ChatIndexOptions = {},
): () => Promise<void> {
  const createWorker =
    options.createWorker ??
    (() =>
      new Worker(workerFile('chat-index-worker', import.meta.url), {
        workerData: { dbPath },
      }));
  const initialBackoffMs = options.initialBackoffMs ?? 1_000;
  const maxBackoffMs = options.maxBackoffMs ?? 30_000;
  const stableMs = options.stableMs ?? 60_000;
  const maxRestarts = options.maxRestarts ?? 5;

  let worker: ChatIndexWorker | null = null;
  let closed: Promise<void> = Promise.resolve();
  let restartTimer: NodeJS.Timeout | null = null;
  let stopped = false;
  let restarts = 0;

  const unsubscribe = store.onBotChange(() => {
    try {
      worker?.postMessage('changed');
    } catch {
      // Worker is exiting; the restart cycle will catch up with missed changes.
    }
  });

  const scheduleRestart = (reason: string): void => {
    if (stopped) {
      return;
    }
    if (restarts >= maxRestarts) {
      note(`Chat indexing stopped after ${maxRestarts} restarts (${reason})`);
      unsubscribe();
      return;
    }
    const delay = Math.min(maxBackoffMs, initialBackoffMs * 2 ** restarts);
    restarts += 1;
    note(`Chat indexing exited (${reason}); restarting in ${delay}ms`);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      spawn(true);
    }, delay);
    restartTimer.unref();
  };

  const spawn = (catchUp: boolean): void => {
    if (stopped) {
      return;
    }
    let next: ChatIndexWorker;
    try {
      next = createWorker();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      note(`Chat indexing failed to start: ${message}`);
      scheduleRestart('spawn error');
      return;
    }
    const startedAt = Date.now();
    worker = next;
    let settled = false;
    let finish!: () => void;
    closed = new Promise<void>((resolve) => {
      finish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
    });
    next.once('error', (error: Error) => {
      note(`Chat indexing stopped: ${error.message}`);
    });
    next.once('exit', (code: number) => {
      if (worker === next) {
        worker = null;
      }
      finish();
      if (stopped) {
        return;
      }
      if (Date.now() - startedAt >= stableMs) {
        restarts = 0;
      }
      scheduleRestart(`code ${code}`);
    });
    next.unref();
    if (catchUp) {
      try {
        next.postMessage('changed');
      } catch {
        // Exit handler will reschedule if the worker died immediately.
      }
    }
  };

  spawn(false);

  return () => {
    if (stopped) {
      return closed;
    }
    stopped = true;
    unsubscribe();
    if (restartTimer !== null) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    const active = worker;
    if (active === null) {
      return closed;
    }
    // Let an active write finish and close SQLite before the last server handle disappears.
    active.ref();
    try {
      active.postMessage('close');
    } catch {
      worker = null;
      closed = Promise.resolve();
      return closed;
    }
    return closed;
  };
}

export type MessageSearch = {
  /** The same messages, asked by a golem. Only through `guardedLookBack`. */
  readonly lookBack: MessageLookup;
  find(query: string, golemIds: readonly string[] | null): Promise<SearchResult>;
  close(): Promise<void>;
};

type Waiting = {
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: Error) => void;
};
type Answer = { readonly id: number; readonly result?: unknown; readonly error?: string };

const waitingMax = 20;
/** The golems leave room for the owner, who waits for the same worker. */
const golemsMax = 4;

export function createMessageSearch(dbPath: string): MessageSearch {
  let worker: Worker | null = null;
  let closingPromise: Promise<void> | null = null;
  let last = 0;
  const waiting = new Map<number, Waiting>();

  const stop = (error: Error): void => {
    worker = null;
    for (const entry of waiting.values()) {
      entry.reject(error);
    }
    waiting.clear();
  };

  const open = (): Worker => {
    if (worker !== null) {
      return worker;
    }
    const next = new Worker(workerFile('search-worker', import.meta.url), {
      workerData: { dbPath },
    });
    next.unref();
    next.on('message', ({ id, result, error }: Answer) => {
      const entry = waiting.get(id);
      waiting.delete(id);
      if (result === undefined) {
        entry?.reject(new Error(error ?? 'the search failed'));
      } else {
        entry?.resolve(result);
      }
    });
    next.on('error', (error: Error) => {
      if (worker === next) stop(error);
    });
    next.on('exit', () => {
      if (worker === next) stop(new Error('the search stopped'));
    });
    worker = next;
    return next;
  };

  const ask = <Result>(request: object): Promise<Result> => {
    if (waiting.size >= waitingMax) {
      return Promise.reject(new Error('too many searches are waiting'));
    }
    return new Promise((resolve, reject) => {
      last += 1;
      waiting.set(last, { resolve: resolve as (result: unknown) => void, reject });
      open().postMessage({ ...request, id: last });
    });
  };

  let looking = 0;
  const askForGolem = async <Result>(request: object): Promise<Result> => {
    if (looking >= golemsMax) throw new Error('too many agents are searching');
    looking += 1;
    try {
      return await ask<Result>(request);
    } finally {
      looking -= 1;
    }
  };

  return {
    find: (query, golemIds) => ask<SearchResult>({ query, golemIds }),
    lookBack: {
      search: (look) => askForGolem<Found>({ look }),
      read: async (id, botId, scope) =>
        (await askForGolem<{ row: FoundRow | null }>({ read: id, botId, scope })).row,
    },
    close() {
      if (closingPromise !== null) {
        return closingPromise;
      }
      const closing = worker;
      stop(new Error('the gateway is closing'));
      closingPromise = closing
        ? closing.terminate().then(
            () => undefined,
            () => undefined,
          )
        : Promise.resolve();
      return closingPromise;
    },
  };
}
