import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { Bot } from '@/modules/bots/core/models/bot.model';
import { ListBotsPort } from '@/modules/bots/core/ports/list-bots.port';

@Injectable()
export class ListBotsUseCase {
  private readonly port = inject(ListBotsPort);

  execute(): Observable<Bot[]> {
    return this.port.list();
  }
}
