import type {
  Board,
  BoardCard,
  BoardSummary,
  CardActivity,
  CardHistory,
  Channel,
  ChatMessage,
  CreateBoardRequest,
  CreateCardRequest,
  MoveCardRequest,
  UpdateBoardRequest,
  UpdateCardRequest,
} from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class BoardsPort {
  abstract list(): Observable<BoardSummary[]>;
  abstract get(boardId: string): Observable<Board>;
  abstract create(request: CreateBoardRequest): Observable<Board>;
  abstract update(boardId: string, patch: UpdateBoardRequest): Observable<Board>;
  abstract remove(boardId: string): Observable<void>;
  abstract createCard(boardId: string, request: CreateCardRequest): Observable<BoardCard>;
  abstract updateCard(
    boardId: string,
    cardId: string,
    patch: UpdateCardRequest,
  ): Observable<BoardCard>;
  abstract moveCard(boardId: string, cardId: string, move: MoveCardRequest): Observable<BoardCard>;
  abstract removeCard(boardId: string, cardId: string): Observable<void>;
  abstract archiveCard(boardId: string, cardId: string): Observable<BoardCard>;
  abstract restoreCard(boardId: string, cardId: string): Observable<BoardCard>;
  abstract archive(boardId: string): Observable<BoardCard[]>;
  abstract cardHistory(
    boardId: string,
    cardId: string,
    before: string | null,
  ): Observable<CardHistory>;
  abstract activity(from: string, to: string): Observable<CardActivity[]>;
  abstract runCard(boardId: string, cardId: string, feedback: string | null): Observable<BoardCard>;
  abstract stopCard(boardId: string, cardId: string): Observable<void>;
  abstract messageCard(boardId: string, cardId: string, content: string): Observable<ChatMessage>;
  abstract runReady(boardId: string): Observable<string[]>;
  abstract openChannel(boardId: string): Observable<Channel>;
  abstract attachFile(boardId: string, cardId: string, file: File): Observable<BoardCard>;
  abstract detachFile(boardId: string, cardId: string, attachmentId: string): Observable<BoardCard>;
}
