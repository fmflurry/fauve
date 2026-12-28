import { Worker } from 'node:worker_threads';
import type { SearchResult } from '@fauve/shared';
import type { Found, FoundRow, MessageLookup } from './look-back.js';
import type { BotStore } from './store.js';
import { workerFile } from './worker-file.js';

/** Wake on committed bot changes, with no polling while the gateway is idle. */
export function startChatIndex(
  dbPath: string,
  store: Pick<BotStore, 'onBotChange'>,
  note: (line: string) => void,
): () => Promise<void> {
  const worker = new Worker(workerFile('chat-index-worker', import.meta.url), {
    workerData: { dbPath },
  });
  const unsubscribe = store.onBotChange(() => worker.postMessage('changed'));
  const closed = new Promise<void>((resolve) => {
    worker.once('error', (error) => note(`Chat indexing stopped: ${error.message}`));
    worker.once('exit', () => {
      unsubscribe();
      resolve();
    });
  });
  worker.unref();
  return () => {
    unsubscribe();
    // Let an active write finish and close SQLite before the last server handle disappears.
    worker.ref();
    worker.postMessage('close');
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
    async close() {
      const closing = worker;
      stop(new Error('the gateway is closing'));
      await closing?.terminate();
    },
  };
}
