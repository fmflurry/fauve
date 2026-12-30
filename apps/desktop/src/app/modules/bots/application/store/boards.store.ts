import type { Board, BoardCard, BoardSummary, CardActivity } from '@fauve/shared';
import { Store } from 'flurryx';

interface BoardsStoreConfig {
  BOARDS: BoardSummary[];
  BOARD: Board;
  ARCHIVE: BoardCard[];
  JOURNAL: CardActivity[];
  PEEK: Board;
}

export const BoardsStore = Store.for<BoardsStoreConfig>().build({ historyLimit: 0 });
