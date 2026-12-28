import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { Bot } from '@/modules/bots/core/models/bot.model';
import { UpdateBotPort, type BotUpdate } from '@/modules/bots/core/ports/update-bot.port';

@Injectable()
export class UpdateBotUseCase {
  private readonly port = inject(UpdateBotPort);

  execute(botId: string, patch: BotUpdate): Observable<Bot> {
    return this.port.update(botId, patch);
  }

  remove(botId: string): Observable<void> {
    return this.port.deleteBot(botId);
  }
}
