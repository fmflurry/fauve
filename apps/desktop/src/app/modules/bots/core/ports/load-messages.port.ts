import type { Observable } from 'rxjs';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';

export abstract class LoadMessagesPort {
  abstract load(botId: string): Observable<ChatMessage[]>;
}
