import { Injectable, inject } from '@angular/core';
import type { GolemSession, RouteTarget, SessionList, UpdateSessionRequest } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { SessionsPort } from '@/modules/bots/core/ports/sessions.port';

@Injectable()
export class SessionsUseCase {
  private readonly port = inject(SessionsPort);

  list(botId: string, prepare?: boolean): Observable<SessionList> {
    return this.port.list(botId, prepare);
  }

  search(botId: string, query: string): Observable<GolemSession[]> {
    return this.port.search(botId, query);
  }

  route(botId: string, messageId: string, to: RouteTarget | null): Observable<SessionList> {
    return this.port.route(botId, messageId, to);
  }

  update(botId: string, sessionId: string, patch: UpdateSessionRequest): Observable<GolemSession> {
    return this.port.update(botId, sessionId, patch);
  }

  forget(botId: string, sessionId: string): Observable<void> {
    return this.port.forget(botId, sessionId);
  }
}
