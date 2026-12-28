import { translate } from '@/core/i18n';
import type { Bot } from '@fauve/shared';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import type { Job } from './companion';

export type Step = { readonly text: string; readonly at: number };

const stepsMax = 30;
const trailsMax = 40;
const latelyMs = 24 * 60 * 60_000;
const latelyMax = 6;

/**
 * Adds the step each job is at. A trail outlives its job for a while, because a lost connection
 * empties the list of jobs until the server has told it again.
 */
export function followSteps(
  before: ReadonlyMap<string, readonly Step[]>,
  jobs: readonly Pick<Job, 'id' | 'status'>[],
  now: number,
): ReadonlyMap<string, readonly Step[]> {
  const moved = jobs.flatMap(({ id, status }) => {
    const steps = before.get(id) ?? [];
    return status === null || steps.at(-1)?.text === status
      ? []
      : [[id, [...steps, { text: status, at: now }].slice(-stepsMax)] as const];
  });
  return moved.length === 0 ? before : new Map([...before, ...moved].slice(-trailsMax));
}

/** The golems that said something in the last day and have nothing in hand now, latest first. */
export function latelyBusy(
  bots: readonly Bot[],
  busy: ReadonlySet<string>,
  now: number,
): readonly Bot[] {
  return bots
    .filter(
      ({ id, lastMessageAt }) =>
        !busy.has(id) && lastMessageAt != null && now - Date.parse(lastMessageAt) < latelyMs,
    )
    .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''))
    .slice(0, latelyMax);
}

/** In one session of the golem, or in its chat with null, or wherever it was last with undefined. */
export function lastWork(
  all: readonly ChatMessage[],
  sessionId?: string | null,
): {
  readonly asked: ChatMessage | null;
  readonly answer: ChatMessage | null;
} {
  const messages =
    sessionId === undefined
      ? all
      : all.filter((message) => (message.sessionId ?? null) === sessionId);
  const roles = messages.map((message) => message.role);
  const asked = roles.lastIndexOf('user');
  const answered = roles.lastIndexOf('assistant');
  return {
    asked: messages[asked] ?? null,
    // An older answer is not the answer to what was asked last.
    answer: answered > asked ? (messages[answered] ?? null) : null,
  };
}

/** "8 min", or "1 h 05". */
export function sinceWords(startedAt: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(startedAt)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return translate('just started');
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}
