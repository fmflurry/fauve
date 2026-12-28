import type { ActivityList, TmuxFrame, TmuxInputPart } from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class ActivityPort {
  abstract list(): Observable<ActivityList>;
  abstract live(itemId: string): Observable<TmuxFrame>;
  abstract send(itemId: string, input: readonly TmuxInputPart[]): Observable<void>;
}
