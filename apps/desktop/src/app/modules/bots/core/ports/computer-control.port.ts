import type { ComputerControl } from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class ComputerControlPort {
  abstract read(botId: string): Observable<ComputerControl>;
  abstract stop(botId: string): Observable<ComputerControl>;
}
