import { Injectable, inject } from '@angular/core';
import type { BotContext } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { ContextGaugePort } from '@/modules/bots/core/ports/context-gauge.port';

@Injectable()
export class ContextGaugeUseCase {
  private readonly port = inject(ContextGaugePort);

  read(botId: string): Observable<BotContext> {
    return this.port.contextGauge(botId);
  }

  compact(botId: string): Observable<BotContext> {
    return this.port.compactContext(botId);
  }
}
