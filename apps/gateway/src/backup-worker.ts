import { chmodSync } from 'node:fs';
import { DatabaseSync, backup } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';

const { source, target } = workerData as { readonly source: string; readonly target: string };

const live = new DatabaseSync(source, { readOnly: true });
try {
  // One batch: a write by the gateway between two batches would start the copy over.
  await backup(live, target, { rate: 2 ** 30 });
} finally {
  live.close();
}
const copy = new DatabaseSync(target);
try {
  copy.exec('PRAGMA journal_mode = DELETE');
  const [row] = copy.prepare('PRAGMA quick_check(1)').all();
  if (row?.['quick_check'] !== 'ok') {
    throw new Error('the copy did not pass its check');
  }
} finally {
  copy.close();
}
if (process.platform !== 'win32') {
  chmodSync(target, 0o600);
}
parentPort?.postMessage('done');
