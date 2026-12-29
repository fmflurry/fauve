import { randomUUID } from 'node:crypto';
import type { Board, BoardSummary } from '@fauve/shared';
import type { BoardStore } from './board-store.js';
import type { ChannelStore, ProjectChannelOutcome } from './channel-store.js';

type Boards = Pick<BoardStore, 'getBoard' | 'onBoardChange'>;
type Channels = Pick<ChannelStore, 'projectChannel' | 'syncProjectChannel'>;

export function syncProjectChannel(
  boards: Pick<Boards, 'getBoard'>,
  channels: Pick<Channels, 'syncProjectChannel'>,
  boardId: string,
  nowIso: string,
  newId: () => string = randomUUID,
  automatic = false,
): ProjectChannelOutcome | 'limit' | null {
  const board = boards.getBoard(boardId);
  if (board === null) {
    return null;
  }
  return channels.syncProjectChannel(
    {
      automatic,
      boardId: board.id,
      title: board.name,
      golemIds: board.golemIds,
      defaultGolemId: board.defaultGolemId,
      newId: newId(),
    },
    nowIso,
  );
}

export function followProjectGolems(
  boards: Boards,
  channels: Pick<Channels, 'syncProjectChannel'>,
  now: () => Date = () => new Date(),
): () => void {
  return boards.onBoardChange((boardId) => {
    try {
      syncProjectChannel(boards, channels, boardId, now().toISOString(), randomUUID, true);
    } catch {
      // A channel that cannot follow now catches up at the next board change or open.
    }
  });
}

export function withChannel<T extends BoardSummary | Board>(
  channels: Pick<Channels, 'projectChannel'>,
  board: T,
): T {
  return { ...board, channelId: channels.projectChannel(board.id)?.id ?? null };
}

export function boardsWithChannels(
  boards: BoardStore,
  channels: Pick<Channels, 'projectChannel'>,
): Pick<BoardStore, 'listBoards' | 'getBoard' | 'createBoard' | 'updateBoard'> {
  return {
    listBoards: () => boards.listBoards().map((board) => withChannel(channels, board)),
    getBoard: (id) => {
      const board = boards.getBoard(id);
      return board === null ? null : withChannel(channels, board);
    },
    createBoard: (board, nowIso) => {
      const created = boards.createBoard(board, nowIso);
      return typeof created === 'string' ? created : withChannel(channels, created);
    },
    updateBoard: (id, patch, nowIso, saveDestination) => {
      const updated = boards.updateBoard(id, patch, nowIso, saveDestination);
      return updated === null || typeof updated === 'string'
        ? updated
        : withChannel(channels, updated);
    },
  };
}
