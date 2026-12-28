import type { BrowserCard } from '@fauve/shared/browser-card';
import type { Observable } from 'rxjs';

export abstract class BrowserCardPort {
  abstract read(botId: string): Observable<BrowserCard>;
}
