import type { Approval } from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class ListApprovalsPort {
  /** Without a golem, what waits on every golem. */
  abstract listPending(botId?: string): Observable<Approval[]>;
}
