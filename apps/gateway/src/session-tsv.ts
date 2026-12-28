import { sessionLine } from '@fauve/shared';
import { printable } from './printable.js';
import type { ArchiveEntry, RouteRow, SessionRow } from './session-store.js';

export const tsvSessionsMax = 12;
export const tsvRoutesMax = 20;

export function cell(text: string, max: number): string {
  const clean = sessionLine(printable(text.replace(/\t/g, ' ')), max);
  return clean.length > 0 ? clean : '-';
}

export function idleFor(sinceIso: string, now: Date): string {
  const ms = Math.max(0, now.getTime() - Date.parse(sinceIso));
  if (!Number.isFinite(ms)) {
    return '-';
  }
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

const stateRank = { waiting: 0, running: 1, idle: 2, closed: 3 } as const;

export function routable(sessions: readonly SessionRow[]): SessionRow[] {
  return sessions
    .filter((session) => session.state !== 'closed')
    .sort(
      (a, b) =>
        stateRank[a.state] - stateRank[b.state] ||
        b.lastActivityAt.localeCompare(a.lastActivityAt) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, tsvSessionsMax);
}

export type SessionsView = {
  readonly text: string;
  readonly aliases: ReadonlyMap<string, string>;
};

export function sessionsTsv(sessions: readonly SessionRow[], now: Date): SessionsView {
  const aliases = new Map<string, string>();
  const rows = routable(sessions).map((session, index) => {
    const alias = `s${index + 1}`;
    aliases.set(alias, session.id);
    const state = session.state === 'idle' && session.done ? 'idle·done' : session.state;
    return [
      alias,
      state,
      cell(session.title, 60),
      cell(session.intent, 160),
      cell(session.progress, 160),
      cell(session.entities.join(' '), 200),
      cell(session.openQuestion ?? '', 200),
      cell(session.lastOwner, 80),
      idleFor(session.lastActivityAt, now),
    ].join('\t');
  });
  const header = 'id\tstate\ttitle\tintent\tprogress\tentities\tquestion\tlast_owner\tidle';
  return { text: [header, ...rows].join('\n'), aliases };
}

export function routesTsv(
  routes: readonly RouteRow[],
  aliases: ReadonlyMap<string, string>,
): string {
  const aliasOf = new Map([...aliases].map(([alias, id]) => [id, alias]));
  const name = (target: string | null): string =>
    target === null ? '-' : target === 'new' ? 'new' : (aliasOf.get(target) ?? 'closed');
  const rows = routes
    .slice(-tsvRoutesMax)
    .map((route) =>
      [
        route.createdAt.slice(11, 16),
        cell(route.message, 80),
        route.mode === 'answered' ? 'self' : name(route.sessionId),
        route.by,
        cell(route.evidence, 40),
        name(route.correctedTo),
      ].join('\t'),
    );
  return ['at\tmessage\tto\tby\tevidence\tcorrected', ...rows].join('\n');
}

export type ArchiveView = {
  readonly text: string;
  readonly aliases: ReadonlyMap<string, string>;
};

export function archiveTsv(entries: readonly ArchiveEntry[], now: Date): ArchiveView {
  const aliases = new Map<string, string>();
  const rows = entries.map((entry, index) => {
    const alias = `a${index + 1}`;
    aliases.set(alias, entry.sessionId);
    return [
      alias,
      cell(entry.title, 60),
      cell(entry.intent, 160),
      cell(entry.digest, 300),
      `${idleFor(entry.closedAt, now)} ago`,
    ].join('\t');
  });
  return { text: ['id\ttitle\tintent\tdigest\tclosed', ...rows].join('\n'), aliases };
}
