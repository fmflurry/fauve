import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { Bot } from '@/modules/bots/core/models/bot.model';
import { CreateBotPort } from '@/modules/bots/core/ports/create-bot.port';

@Injectable()
export class CreateBotUseCase {
  private readonly port = inject(CreateBotPort);

  execute(
    name: string,
    description?: string,
    template?: import('@fauve/shared').CreateBotRequest['template'],
  ): Observable<Bot> {
    return this.port.create(name, description, template);
  }
}
