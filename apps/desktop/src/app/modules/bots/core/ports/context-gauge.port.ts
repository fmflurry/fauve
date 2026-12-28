import type { BotContext } from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class ContextGaugePort {
  abstract contextGauge(botId: string): Observable<BotContext>;
  abstract compactContext(botId: string): Observable<BotContext>;
}
