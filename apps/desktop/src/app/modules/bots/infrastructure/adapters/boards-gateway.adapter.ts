import { Injectable, inject } from '@angular/core';
import {
  parseArchivedCards,
  parseBoard,
  parseBoardActivityList,
  parseCardHistory,
  parseBoardCard,
  parseBoardList,
  parseChannel,
  parseMessageAnswer,
  parseRunReadyAnswer,
  type Board,
  type BoardCard,
  type BoardSummary,
  type CardActivity,
  type CardHistory,
  type Channel,
  type ChatMessage,
  type CreateBoardRequest,
  type CreateCardRequest,
  type MoveCardRequest,
  type UpdateBoardRequest,
  type UpdateCardRequest,
} from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { BoardsPort } from '@/modules/bots/core/ports/boards.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class BoardsGatewayAdapter extends BoardsPort {
  private readonly endpoint = inject(GatewayEndpoint);

  list(): Observable<BoardSummary[]> {
    return request(() => this.endpoint.get('/v1/boards')).pipe(
      map((payload) => {
        const parsed = parseBoardList(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The board list is invalid');
        }
        return parsed.data.boards;
      }),
    );
  }

  get(boardId: string): Observable<Board> {
    return request(() => this.endpoint.get(boardPath(boardId))).pipe(map(board));
  }

  create(body: CreateBoardRequest): Observable<Board> {
    return request(() => this.endpoint.post('/v1/boards', body)).pipe(map(board));
  }

  update(boardId: string, patch: UpdateBoardRequest): Observable<Board> {
    return request(() => this.endpoint.patch(boardPath(boardId), patch)).pipe(map(board));
  }

  remove(boardId: string): Observable<void> {
    return request(() => this.endpoint.delete(boardPath(boardId))).pipe(map(() => undefined));
  }

  createCard(boardId: string, body: CreateCardRequest): Observable<BoardCard> {
    return request(() => this.endpoint.post(`${boardPath(boardId)}/cards`, body)).pipe(map(card));
  }

  updateCard(boardId: string, cardId: string, patch: UpdateCardRequest): Observable<BoardCard> {
    return request(() => this.endpoint.patch(cardPath(boardId, cardId), patch)).pipe(map(card));
  }

  moveCard(boardId: string, cardId: string, move: MoveCardRequest): Observable<BoardCard> {
    return request(() => this.endpoint.post(`${cardPath(boardId, cardId)}/move`, move)).pipe(
      map(card),
    );
  }

  removeCard(boardId: string, cardId: string): Observable<void> {
    return request(() => this.endpoint.delete(cardPath(boardId, cardId))).pipe(
      map(() => undefined),
    );
  }

  archiveCard(boardId: string, cardId: string): Observable<BoardCard> {
    return request(() => this.endpoint.post(`${cardPath(boardId, cardId)}/archive`, {})).pipe(
      map(card),
    );
  }

  restoreCard(boardId: string, cardId: string): Observable<BoardCard> {
    return request(() => this.endpoint.post(`${cardPath(boardId, cardId)}/restore`, {})).pipe(
      map(card),
    );
  }

  archive(boardId: string): Observable<BoardCard[]> {
    return request(() => this.endpoint.get(`${boardPath(boardId)}/archive`)).pipe(
      map((payload) => {
        const parsed = parseArchivedCards(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The archive is invalid');
        }
        return parsed.data.cards;
      }),
    );
  }

  cardHistory(boardId: string, cardId: string, before: string | null): Observable<CardHistory> {
    const query = before ? `?before=${encodeURIComponent(before)}` : '';
    return request(() => this.endpoint.get(`${cardPath(boardId, cardId)}/history${query}`)).pipe(
      map((payload) => {
        const parsed = parseCardHistory(payload);
        if (!parsed.success) throw new GatewayRequestError('invalid', 'Invalid card history');
        return parsed.data;
      }),
    );
  }

  activity(from: string, to: string): Observable<CardActivity[]> {
    const query = `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    return request(() => this.endpoint.get(`/v1/boards/activity${query}`)).pipe(
      map((payload) => {
        const parsed = parseBoardActivityList(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The board journal is invalid');
        }
        return parsed.data.events;
      }),
    );
  }

  runCard(boardId: string, cardId: string, feedback: string | null): Observable<BoardCard> {
    return request(() =>
      this.endpoint.post(`${cardPath(boardId, cardId)}/run`, feedback === null ? {} : { feedback }),
    ).pipe(map(card));
  }

  stopCard(boardId: string, cardId: string): Observable<void> {
    return request(() => this.endpoint.post(`${cardPath(boardId, cardId)}/stop`, {})).pipe(
      map(() => undefined),
    );
  }

  attachFile(boardId: string, cardId: string, file: File): Observable<BoardCard> {
    const path = `${cardPath(boardId, cardId)}/attachments?name=${encodeURIComponent(file.name)}`;
    return request(() => this.endpoint.postFile(path, file)).pipe(map(card));
  }

  detachFile(boardId: string, cardId: string, attachmentId: string): Observable<BoardCard> {
    return request(() =>
      this.endpoint.delete(
        `${cardPath(boardId, cardId)}/attachments/${encodeURIComponent(attachmentId)}`,
      ),
    ).pipe(map(card));
  }

  messageCard(boardId: string, cardId: string, content: string): Observable<ChatMessage> {
    return request(() =>
      this.endpoint.post(`${cardPath(boardId, cardId)}/message`, { content }),
    ).pipe(
      map((payload) => {
        const parsed = parseMessageAnswer(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The message answer is invalid');
        }
        return parsed.data.message;
      }),
    );
  }

  openChannel(boardId: string): Observable<Channel> {
    return request(() => this.endpoint.post(`${boardPath(boardId)}/channel`, {})).pipe(
      map((payload) => {
        const parsed = parseChannel(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The project channel is invalid');
        }
        return parsed.data;
      }),
    );
  }

  runReady(boardId: string): Observable<string[]> {
    return request(() => this.endpoint.post(`${boardPath(boardId)}/run`, {})).pipe(
      map((payload) => {
        const parsed = parseRunReadyAnswer(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The run answer is invalid');
        }
        return parsed.data.started;
      }),
    );
  }
}

function request(send: () => Promise<unknown>): Observable<unknown> {
  return defer(() => from(send()));
}

function boardPath(boardId: string): string {
  return `/v1/boards/${encodeURIComponent(boardId)}`;
}

function cardPath(boardId: string, cardId: string): string {
  return `${boardPath(boardId)}/cards/${encodeURIComponent(cardId)}`;
}

function board(payload: unknown): Board {
  const parsed = parseBoard(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid', 'The board is invalid');
  }
  return parsed.data;
}

function card(payload: unknown): BoardCard {
  const parsed = parseBoardCard(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid', 'The card is invalid');
  }
  return parsed.data;
}
