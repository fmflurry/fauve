import type { BotTurn } from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class StopTurnPort {
  abstract stop(botId: string, turnId: string): Observable<readonly BotTurn[]>;
}
