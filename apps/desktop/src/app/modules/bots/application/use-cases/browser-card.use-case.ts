import { Injectable, inject } from '@angular/core';
import type { BrowserCard } from '@fauve/shared/browser-card';
import type { Observable } from 'rxjs';
import { BrowserCardPort } from '@/modules/bots/core/ports/browser-card.port';

@Injectable()
export class BrowserCardUseCase {
  private readonly port = inject(BrowserCardPort);

  read(botId: string): Observable<BrowserCard> {
    return this.port.read(botId);
  }
}
