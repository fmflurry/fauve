import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { MessageReaction } from '@fauve/shared';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import { MessageActionsPort } from '@/modules/bots/core/ports/message-actions.port';
import { toggledReactions } from '@/modules/bots/core/rules/reactions';

@Injectable()
export class MessageActionsUseCase {
  private readonly port = inject(MessageActionsPort);

  react(message: ChatMessage, reaction: MessageReaction): Observable<ChatMessage> {
    return this.port.react(
      message.botId,
      message.id,
      toggledReactions(message.reactions, reaction),
    );
  }

  remove(message: ChatMessage): Observable<void> {
    return this.port.remove(message.botId, message.id);
  }
}
