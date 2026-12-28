import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { BotLayout } from '@fauve/shared';
import { BotLayoutPort } from '@/modules/bots/core/ports/bot-layout.port';

@Injectable()
export class BotLayoutUseCase {
  private readonly port = inject(BotLayoutPort);

  sections(): Observable<string[]> {
    return this.port.sections();
  }

  save(layout: BotLayout): Observable<string[]> {
    return this.port.saveLayout(layout);
  }
}
