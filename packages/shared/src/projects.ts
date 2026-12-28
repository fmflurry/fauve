import { channelParticipantsMax } from './channels.js';
import type { BoardCard, BoardColumn, BoardSummary } from './boards.js';

export const projectColors = [
  '#d97757',
  '#4f8fd6',
  '#3fa37a',
  '#b36ad1',
  '#d6a23f',
  '#d1577e',
  '#3aa3b3',
  '#8a8f3a',
] as const;

export const activeColumns = [
  'todo',
  'running',
  'review',
] as const satisfies readonly BoardColumn[];

export function textHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function projectColor(board: Pick<BoardSummary, 'id' | 'color'>): string {
  return board.color ?? projectColors[textHash(board.id) % projectColors.length] ?? '#4f8fd6';
}

export function projectGolemIds(
  manual: readonly string[],
  cards: readonly Pick<BoardCard, 'golemId'>[],
): string[] {
  const seen = new Set<string>();
  const golems: string[] = [];
  for (const golemId of [...manual, ...cards.map((card) => card.golemId)]) {
    if (golemId !== null && !seen.has(golemId)) {
      seen.add(golemId);
      golems.push(golemId);
    }
  }
  return golems;
}

export function activeCardCount(counts: BoardSummary['counts']): number {
  return activeColumns.reduce((total, column) => total + (counts[column] ?? 0), 0);
}

export function projectChannelBearer(
  golemIds: readonly string[],
  defaultGolemId: string | null,
): string | null {
  if (defaultGolemId !== null && golemIds.includes(defaultGolemId)) {
    return defaultGolemId;
  }
  return golemIds[0] ?? null;
}

export function projectChannelParticipants(
  current: readonly string[],
  golemIds: readonly string[],
  max: number = channelParticipantsMax,
): string[] {
  const participants = [...current];
  for (const golemId of golemIds) {
    if (participants.length >= max) {
      break;
    }
    if (!participants.includes(golemId)) {
      participants.push(golemId);
    }
  }
  return participants;
}
