import {
  fchmodSync,
  constants,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  realpathSync,
  fstatSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const othersMask = 0o077;

type Settings = {
  readonly dataDir: string;
  readonly dbPath: string;
  readonly note: (line: string) => void;
  readonly platform?: NodeJS.Platform;
  readonly home?: string;
};

export function protectDataFiles(settings: Settings): void {
  const { dataDir, dbPath, note } = settings;
  if ((settings.platform ?? process.platform) === 'win32') {
    mkdirSync(dataDir, { recursive: true });
    return;
  }
  const created = mkdirSync(dataDir, { recursive: true, mode: 0o700 }) !== undefined;
  const folder = realpathSync(dataDir);
  const holdsOtherThings = [
    settings.home ?? homedir(),
    process.cwd(),
    path.parse(folder).root,
  ].some((shared) => existsSync(shared) && realpathSync(shared) === folder);
  if (!created && !holdsOtherThings) {
    tighten(folder, 0o700, note);
  }
  // SQLite gives its -wal and -shm files the mode of the database file.
  closeSync(
    openSync(
      dbPath,
      constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      0o600,
    ),
  );
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    if (existsSync(file)) {
      tighten(file, 0o600, note);
    }
  }
}

function tighten(target: string, mode: number, note: (line: string) => void): void {
  try {
    const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if ((mode === 0o600 ? stat.isFile() : stat.isDirectory()) && (stat.mode & othersMask) !== 0) {
        fchmodSync(fd, mode);
        note(`${target} was readable by other users of this host; it is now yours alone`);
      }
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    note(`${target} may be readable by other users of this host: ${(error as Error).message}`);
  }
}
