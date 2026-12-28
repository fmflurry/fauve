import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import { LoadMessagesPort } from '@/modules/bots/core/ports/load-messages.port';

@Injectable()
export class LoadMessagesUseCase {
  private readonly port = inject(LoadMessagesPort);

  execute(botId: string): Observable<ChatMessage[]> {
    return this.port.load(botId);
  }
}
