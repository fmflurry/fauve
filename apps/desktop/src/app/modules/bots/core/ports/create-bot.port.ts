import type { Observable } from 'rxjs';
import type { Bot } from '@/modules/bots/core/models/bot.model';

export abstract class CreateBotPort {
  abstract create(
    name: string,
    description?: string,
    template?: import('@fauve/shared').CreateBotRequest['template'],
  ): Observable<Bot>;
}
