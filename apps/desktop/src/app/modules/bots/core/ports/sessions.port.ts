import type { GolemSession, RouteTarget, SessionList, UpdateSessionRequest } from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class SessionsPort {
  abstract list(botId: string, prepare?: boolean): Observable<SessionList>;
  abstract search(botId: string, query: string): Observable<GolemSession[]>;
  abstract route(botId: string, messageId: string, to: RouteTarget | null): Observable<SessionList>;
  abstract update(
    botId: string,
    sessionId: string,
    patch: UpdateSessionRequest,
  ): Observable<GolemSession>;
  abstract forget(botId: string, sessionId: string): Observable<void>;
}
