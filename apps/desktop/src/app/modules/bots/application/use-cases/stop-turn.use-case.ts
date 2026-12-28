import { Injectable, inject } from '@angular/core';
import type { BotTurn } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { StopTurnPort } from '@/modules/bots/core/ports/stop-turn.port';

@Injectable()
export class StopTurnUseCase {
  private readonly port = inject(StopTurnPort);

  execute(botId: string, turnId: string): Observable<readonly BotTurn[]> {
    return this.port.stop(botId, turnId);
  }
}
