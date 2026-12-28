import { lstat, opendir, statfs } from 'node:fs/promises';
import path from 'node:path';
import { doctorGolemId, fauveVersion } from '@fauve/shared';
import type { AgentCatalog } from './agent-catalog.js';
import type { BotStore } from './store.js';

const day = 86_400_000;
const mib = 1024 ** 2;
const size = (bytes: number) => (bytes / mib).toFixed(1) + ' MiB';
const folders = [
  'workspace',
  'shared',
  'attachments',
  'screenshots',
  'sandbox',
  'profiles',
  'voice',
];
const database = ['fauve.sqlite', 'fauve.sqlite-wal', 'fauve.sqlite-shm'];

type Area = { bytes: number; old: number; count: number; largest: number };
type Report = { text: string; warnings: string[] };

// Inspect metadata only. Never put filenames, attachment tokens or profile names in a report.
export async function inspectStorage(root: string, now: Date, limit = 20000): Promise<Report> {
  const warnings: string[] = [];
  const lines: string[] = [];
  const disk = await statfs(root).catch(() => null);
  if (disk) {
    const free = disk.bavail * disk.bsize;
    lines.push('Free disk space: ' + size(free));
    if (free < 1024 * mib) warnings.push('Less than 1 GiB of free disk space.');
  } else lines.push('Free disk space unavailable.');
  const areas = new Map<string, Area>();
  let partial = false;
  const queue = [{ folder: root, area: '' }];
  const deadline = Date.now() + 3000;
  scan: for (const { folder, area } of queue) {
    if (Date.now() > deadline) {
      partial = true;
      break;
    }
    try {
      if (!(await lstat(folder)).isDirectory()) continue;
      for await (const entry of await opendir(folder)) {
        if (--limit < 0 || Date.now() > deadline) {
          partial = true;
          break scan;
        }
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) {
          if (area || folders.includes(entry.name))
            queue.push({ folder: file, area: area || entry.name });
          continue;
        }
        if (!entry.isFile() || (!area && !database.includes(entry.name))) continue;
        const stat = await lstat(file).catch(() => null);
        if (!stat) {
          partial = true;
          continue;
        }
        if (!stat.isFile()) continue;
        const key = area || 'database';
        const stats = areas.get(key) ?? { bytes: 0, old: 0, count: 0, largest: 0 };
        stats.bytes += stat.size;
        stats.largest = Math.max(stats.largest, stat.size);
        if (now.getTime() - stat.mtimeMs >= 365 * day) {
          stats.old += stat.size;
          stats.count++;
        }
        areas.set(key, stats);
      }
    } catch {
      partial = true;
    }
  }
  for (const [area, stats] of areas) {
    lines.push(
      `- ${area}: ${size(stats.bytes)}, largest file ${size(stats.largest)}, unchanged for at least 365 days: ${stats.count} files (${size(stats.old)})`,
    );
    if (area !== 'database' && stats.old >= 100 * mib)
      warnings.push(`Review ${area}: ${size(stats.old)} unchanged for at least a year.`);
  }
  if (partial) lines.push('Partial scan. Some entries could not be checked.');
  return { text: lines.join('\n'), warnings };
}

export function medicHealth(
  root: string,
  store: BotStore,
  scheduler: () => boolean,
  agents?: AgentCatalog,
) {
  const failedCount = () =>
    [...store.failedRoutineCounts().values()].reduce((sum, n) => sum + n, 0);
  let cached: { at: number; report: Promise<Report> } | undefined;
  function storage(now: Date, fresh = false) {
    if (!cached || fresh || now.getTime() - cached.at > 5 * 60_000)
      cached = { at: now.getTime(), report: inspectStorage(root, now) };
    return cached.report;
  }
  async function report(now: Date, fresh = false) {
    const { text, warnings } = await storage(now, fresh);
    const failed = failedCount();
    return [
      `Gateway health · Fauve ${fauveVersion} · Node ${process.version}`,
      `Scheduler ${scheduler() ? 'on' : 'off'}. Routines whose latest run failed: ${failed}.`,
      ...(agents
        ? [
            'Installed ACP agents: ' +
              (agents
                .list()
                .filter((a) => a.installed)
                .map((a) => a.id)
                .join(', ') || 'none'),
          ]
        : []),
      text,
      ...warnings,
      'Age alone does not establish that a file is unused. Review before cleanup. No files were removed.',
    ].join('\n');
  }
  async function check(now: Date) {
    if (!scheduler()) return;
    const warnings = [...(await storage(now, true)).warnings];
    if (!scheduler() || !store.getBot(doctorGolemId)) return;
    const failed = failedCount();
    if (failed)
      warnings.push(
        `Routines whose latest run failed: ${failed}. Ask me to check the affected golems.`,
      );
    if (!warnings.length) return;
    // At most one health reminder per week, including across gateway restarts.
    const week = Math.floor(now.getTime() / (7 * day));
    const id = 'd0c70601-6013-4b07-8000-' + String(week).padStart(12, '0');
    if (!store.getMessage(doctorGolemId, id))
      store.appendMessage({
        id,
        botId: doctorGolemId,
        role: 'assistant',
        origin: 'routine',
        createdAt: now.toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
        content: [...warnings, 'No files were removed. Send /health for a fresh report.'].join(
          '\n',
        ),
      });
  }
  return { report, check };
}
