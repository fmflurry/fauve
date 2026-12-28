import type { Observable } from 'rxjs';
import type { MessageReaction } from '@fauve/shared';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';

export abstract class MessageActionsPort {
  abstract react(
    botId: string,
    messageId: string,
    reactions: readonly MessageReaction[],
  ): Observable<ChatMessage>;
  abstract remove(botId: string, messageId: string): Observable<void>;
}
