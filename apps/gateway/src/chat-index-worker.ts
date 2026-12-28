import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { createChatIndexer, prepareChatIndex } from './chat-index.ts';

const db = new DatabaseSync((workerData as { readonly dbPath: string }).dbPath);
db.exec('PRAGMA synchronous = NORMAL');
let batch: (() => boolean) | undefined;
let timer: NodeJS.Timeout | undefined;
let deferUntil = 0;

function run(): void {
  timer = undefined;
  deferUntil = 0;
  const start = performance.now();
  try {
    if (!batch) {
      prepareChatIndex(db);
      batch = createChatIndexer(db);
    }
    // Yield to the gateway between write transactions, including after a slow FTS merge.
    if (batch()) timer = setTimeout(run, Math.max(5, 2 * (performance.now() - start)));
  } catch (error) {
    // SQLITE_BUSY or SQLITE_LOCKED. The gateway writer has priority.
    const code = ((error as { errcode?: number }).errcode ?? 0) & 0xff;
    if (code !== 5 && code !== 6) throw error;
    timer = setTimeout(run, 250);
  }
}

parentPort?.on('message', (message: 'changed' | 'close') => {
  if (message === 'close') {
    clearTimeout(timer);
    db.close();
    parentPort?.close();
  } else {
    // Let a burst of chat writes finish first, but still make progress on a busy host.
    const now = performance.now();
    if (!deferUntil) deferUntil = now + 1_000;
    if (now < deferUntil) {
      clearTimeout(timer);
      timer = setTimeout(run, Math.min(250, deferUntil - now));
    }
  }
});
run();
