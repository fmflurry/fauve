import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { statfs } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  isBackupId,
  manualBackupsMax,
  parseRestoreRequest,
  type Backup,
  type BackupKind,
  type BackupState,
} from '@fauve/shared';
import { workerFile } from './worker-file.js';

const dayMs = 86_400_000;
const spareBytes = 200 * 1024 ** 2;
const kept: Partial<Record<BackupKind, number>> = { daily: 7, 'before-restore': 3 };

export type BackupPlaces = {
  readonly dbPath: string;
  readonly folder: string;
  readonly marker: string;
};

export type BackupRefusal = 'busy' | 'limit' | 'not_found' | 'restoring';

export type Backups = {
  state(): BackupState;
  start(kind?: BackupKind): BackupRefusal | null;
  settled(): Promise<void>;
  remove(id: string): BackupRefusal | null;
  restore(id: string): BackupRefusal | null;
  cancelRestore(): void;
  daily(): void;
};

export function backupPlaces(dbPath: string, env: NodeJS.ProcessEnv): BackupPlaces {
  const data = path.dirname(dbPath);
  return {
    dbPath,
    folder: path.resolve(env['FAUVE_BACKUP_DIR']?.trim() || path.join(data, 'backups')),
    marker: path.join(data, 'restore.json'),
  };
}

export function backupId(kind: BackupKind, at: Date): string {
  return `fauve-${at.toISOString().replace(/[-:.]/g, '')}-${kind}.sqlite`;
}

export function listBackups(folder: string): Backup[] {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return [];
  }
  return names
    .filter(isBackupId)
    .flatMap((id) => {
      const [, stamp = '', kind = ''] = id.match(/^fauve-(\d{8}T\d{9})Z-(.+)\.sqlite$/) ?? [];
      const createdAt = stamp.replace(
        /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})$/,
        '$1-$2-$3T$4:$5:$6.$7Z',
      );
      try {
        const { size } = statSync(path.join(folder, id));
        return [{ id, kind: kind as BackupKind, createdAt, bytes: size }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function clearPartials(folder: string): void {
  if (!existsSync(folder)) {
    return;
  }
  for (const name of readdirSync(folder)) {
    if (/^fauve-.*\.sqlite\.partial(?:-journal|-wal|-shm)?$/.test(name)) {
      rmSync(path.join(folder, name), { force: true });
    }
  }
}

export function pruneBackups(folder: string, keep: string | null = null): void {
  const backups = listBackups(folder).filter((backup) => backup.id !== keep);
  for (const [kind, max] of Object.entries(kept)) {
    for (const old of backups.filter((backup) => backup.kind === kind).slice(max)) {
      rmSync(path.join(folder, old.id), { force: true });
    }
  }
  const damaged = readdirSync(folder).filter((name) => /^fauve-.*\.sqlite\.damaged/.test(name));
  const newest = damaged.sort().at(-1)?.split('.sqlite')[0] ?? '';
  for (const name of damaged.filter((entry) => !entry.startsWith(newest))) {
    rmSync(path.join(folder, name), { force: true });
  }
}

export function forgetRestore(marker: string): void {
  rmSync(marker, { force: true });
  rmSync(`${marker}.tries`, { force: true });
}

export function pendingRestore(marker: string): string | null {
  try {
    const parsed = parseRestoreRequest(JSON.parse(readFileSync(marker, 'utf8')));
    return parsed.success ? parsed.data.id : null;
  } catch {
    return null;
  }
}

function copyInWorker(source: string, target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile('backup-worker', import.meta.url), {
      workerData: { source, target },
    });
    worker.once('message', () => resolve());
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`the copy stopped with code ${code}`)));
  });
}

export function databaseFootprintBytes(dbPath: string): number {
  let walSize = 0;
  try {
    walSize = statSync(`${dbPath}-wal`).size;
  } catch {
    // Missing or inaccessible WAL file contributes 0 bytes.
  }
  return statSync(dbPath).size + walSize;
}

export function createBackups(options: {
  readonly places: BackupPlaces;
  readonly automatic: boolean;
  readonly now: () => Date;
  readonly log: (line: string) => void;
  readonly copy?: (source: string, target: string) => Promise<void>;
  readonly freeSpace?: (folder: string) => Promise<number>;
}): Backups {
  const { places, now, log } = options;
  const { folder, marker, dbPath } = places;
  const copy = options.copy ?? copyInWorker;
  const freeSpace =
    options.freeSpace ??
    (async (dir: string): Promise<number> => {
      const disk = await statfs(dir);
      return disk.bavail * disk.bsize;
    });
  let running: Promise<void> | null = null;
  let error: string | null = null;

  const save = async (kind: BackupKind): Promise<void> => {
    const id = backupId(kind, now());
    const partial = path.join(folder, `${id}.partial`);
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      clearPartials(folder);
      const available = await freeSpace(folder);
      if (available < databaseFootprintBytes(dbPath) + spareBytes) {
        throw new Error('there is not enough free disk space');
      }
      closeSync(openSync(partial, 'w', 0o600));
      await copy(dbPath, partial);
      renameSync(partial, path.join(folder, id));
      pruneBackups(folder, pendingRestore(marker));
      error = null;
      log(`backup: saved ${id}`);
    } catch (failure) {
      try {
        rmSync(partial, { force: true });
      } catch (cleanup) {
        log('backup cleanup failed: ' + String(cleanup));
      }
      error = (failure as Error).message;
      log(`backup: failed, ${error}`);
    }
  };

  const start = (kind: BackupKind = 'manual'): BackupRefusal | null => {
    if (running !== null) {
      return 'busy';
    }
    if (
      kind === 'manual' &&
      listBackups(folder).filter((backup) => backup.kind === 'manual').length >= manualBackupsMax
    ) {
      return 'limit';
    }
    running = save(kind).finally(() => {
      running = null;
    });
    return null;
  };

  const has = (id: string): boolean => listBackups(folder).some((backup) => backup.id === id);

  return {
    state: () => ({
      backups: listBackups(folder),
      folder,
      automatic: options.automatic,
      running: running !== null,
      error,
      restoring: pendingRestore(marker),
    }),
    start,
    settled: () => running ?? Promise.resolve(),
    remove(id) {
      if (!isBackupId(id) || !has(id)) {
        return 'not_found';
      }
      if (pendingRestore(marker) === id) {
        return 'restoring';
      }
      rmSync(path.join(folder, id), { force: true });
      return null;
    },
    restore(id) {
      if (!isBackupId(id) || !has(id)) {
        return 'not_found';
      }
      forgetRestore(marker);
      writeFileSync(`${marker}.new`, JSON.stringify({ id }), { mode: 0o600 });
      renameSync(`${marker}.new`, marker);
      log(`backup: ${id} will be restored at the next start`);
      return null;
    },
    cancelRestore() {
      forgetRestore(marker);
    },
    daily() {
      // A backup due to be restored must not be pruned before the restart.
      if (!options.automatic || pendingRestore(marker) !== null) {
        return;
      }
      const last = listBackups(folder).find((backup) => backup.kind === 'daily');
      if (last === undefined || now().getTime() - Date.parse(last.createdAt) >= dayMs) {
        start('daily');
      }
    },
  };
}
