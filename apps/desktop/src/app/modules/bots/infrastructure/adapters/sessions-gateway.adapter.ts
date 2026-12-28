import { Injectable, inject } from '@angular/core';
import {
  parseGolemSession,
  parseSessionList,
  type GolemSession,
  type RouteTarget,
  type SessionList,
  type UpdateSessionRequest,
} from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { SessionsPort } from '@/modules/bots/core/ports/sessions.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class SessionsGatewayAdapter extends SessionsPort {
  private readonly endpoint = inject(GatewayEndpoint);

  list(botId: string, prepare?: boolean): Observable<SessionList> {
    return request(() =>
      this.endpoint.get(sessionsPath(botId) + (prepare ? '?prepare=1' : '')),
    ).pipe(map(list));
  }

  search(botId: string, query: string): Observable<GolemSession[]> {
    return request(() =>
      this.endpoint.get(`${sessionsPath(botId)}?q=${encodeURIComponent(query)}`),
    ).pipe(map((payload) => list(payload).sessions));
  }

  route(botId: string, messageId: string, to: RouteTarget | null): Observable<SessionList> {
    return request(() =>
      this.endpoint.post(
        `/v1/bots/${encodeURIComponent(botId)}/messages/${encodeURIComponent(messageId)}/route`,
        { to },
      ),
    ).pipe(map(list));
  }

  update(botId: string, sessionId: string, patch: UpdateSessionRequest): Observable<GolemSession> {
    return request(() =>
      this.endpoint.patch(`${sessionsPath(botId)}/${encodeURIComponent(sessionId)}`, patch),
    ).pipe(
      map((payload) => {
        const parsed = parseGolemSession(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid_response', 'The session is invalid');
        }
        return parsed.data;
      }),
    );
  }

  forget(botId: string, sessionId: string): Observable<void> {
    return request(() =>
      this.endpoint.delete(`${sessionsPath(botId)}/${encodeURIComponent(sessionId)}/archive`),
    ).pipe(map(() => undefined));
  }
}

function request(send: () => Promise<unknown>): Observable<unknown> {
  return defer(() => from(send()));
}

function sessionsPath(botId: string): string {
  return `/v1/bots/${encodeURIComponent(botId)}/sessions`;
}

function list(payload: unknown): SessionList {
  const parsed = parseSessionList(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid_response', 'The session list is invalid');
  }
  return parsed.data;
}
