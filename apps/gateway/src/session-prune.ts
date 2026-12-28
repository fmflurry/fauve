import { sessionsOpenMax } from '@fauve/shared';
import type { SessionRow } from './session-store.js';

export const doneCloseMs = 15 * 60_000;
export const idleCloseMs = 60 * 60_000;
export const waitingCloseMs = 4 * 60 * 60_000;
export const agentSessionKeptMs = 30 * 24 * 60 * 60_000;

export type CloseReason = 'done' | 'idle' | 'waiting';

export function closeDue(
  session: Pick<SessionRow, 'state' | 'done' | 'lastActivityAt'>,
  now: Date,
): CloseReason | null {
  if (session.state === 'closed' || session.state === 'running') {
    return null;
  }
  const quiet = now.getTime() - Date.parse(session.lastActivityAt);
  if (!Number.isFinite(quiet)) {
    return null;
  }
  if (session.state === 'waiting') {
    return quiet >= waitingCloseMs ? 'waiting' : null;
  }
  if (session.done) {
    return quiet >= doneCloseMs ? 'done' : null;
  }
  return quiet >= idleCloseMs ? 'idle' : null;
}

export function evictable(
  open: readonly SessionRow[],
  busy: (sessionId: string) => boolean,
  max = sessionsOpenMax,
): SessionRow | null {
  if (open.length < max) {
    return null;
  }
  const oldestFirst = (a: SessionRow, b: SessionRow): number =>
    a.lastActivityAt.localeCompare(b.lastActivityAt) || a.id.localeCompare(b.id);
  const free = open.filter((session) => session.state !== 'running' && !busy(session.id));
  return (
    free.filter((session) => session.state === 'idle').sort(oldestFirst)[0] ??
    free.filter((session) => session.state === 'waiting').sort(oldestFirst)[0] ??
    null
  );
}
