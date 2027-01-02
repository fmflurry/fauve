import { Injectable, inject } from '@angular/core';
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
import { BoardsPort } from '@/modules/bots/core/ports/boards.port';

@Injectable()
export class BoardsUseCase {
  private readonly port = inject(BoardsPort);

  list(): Observable<BoardSummary[]> {
    return this.port.list();
  }

  get(boardId: string): Observable<Board> {
    return this.port.get(boardId);
  }

  create(request: CreateBoardRequest): Observable<Board> {
    return this.port.create(request);
  }

  update(boardId: string, patch: UpdateBoardRequest): Observable<Board> {
    return this.port.update(boardId, patch);
  }

  remove(boardId: string): Observable<void> {
    return this.port.remove(boardId);
  }

  createCard(boardId: string, request: CreateCardRequest): Observable<BoardCard> {
    return this.port.createCard(boardId, request);
  }

  updateCard(boardId: string, cardId: string, patch: UpdateCardRequest): Observable<BoardCard> {
    return this.port.updateCard(boardId, cardId, patch);
  }

  moveCard(boardId: string, cardId: string, move: MoveCardRequest): Observable<BoardCard> {
    return this.port.moveCard(boardId, cardId, move);
  }

  removeCard(boardId: string, cardId: string): Observable<void> {
    return this.port.removeCard(boardId, cardId);
  }

  archiveCard(boardId: string, cardId: string): Observable<BoardCard> {
    return this.port.archiveCard(boardId, cardId);
  }

  restoreCard(boardId: string, cardId: string): Observable<BoardCard> {
    return this.port.restoreCard(boardId, cardId);
  }

  archive(boardId: string): Observable<BoardCard[]> {
    return this.port.archive(boardId);
  }

  cardHistory(boardId: string, cardId: string, before: string | null): Observable<CardHistory> {
    return this.port.cardHistory(boardId, cardId, before);
  }

  activity(from: string, to: string): Observable<CardActivity[]> {
    return this.port.activity(from, to);
  }

  runCard(boardId: string, cardId: string, feedback: string | null): Observable<BoardCard> {
    return this.port.runCard(boardId, cardId, feedback);
  }

  stopCard(boardId: string, cardId: string): Observable<void> {
    return this.port.stopCard(boardId, cardId);
  }

  messageCard(boardId: string, cardId: string, content: string): Observable<ChatMessage> {
    return this.port.messageCard(boardId, cardId, content);
  }

  runReady(boardId: string): Observable<string[]> {
    return this.port.runReady(boardId);
  }

  openChannel(boardId: string): Observable<Channel> {
    return this.port.openChannel(boardId);
  }

  attachFile(boardId: string, cardId: string, file: File): Observable<BoardCard> {
    return this.port.attachFile(boardId, cardId, file);
  }

  detachFile(boardId: string, cardId: string, attachmentId: string): Observable<BoardCard> {
    return this.port.detachFile(boardId, cardId, attachmentId);
  }
}
