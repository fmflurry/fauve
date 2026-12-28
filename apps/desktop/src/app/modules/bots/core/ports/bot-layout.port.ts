import type { Observable } from 'rxjs';
import type { BotLayout } from '@fauve/shared';

export abstract class BotLayoutPort {
  abstract sections(): Observable<string[]>;
  abstract saveLayout(layout: BotLayout): Observable<string[]>;
}
