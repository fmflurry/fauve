import { Injectable, inject } from '@angular/core';
import type { ActivityList, TmuxFrame, TmuxInputPart } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { ActivityPort } from '@/modules/bots/core/ports/activity.port';

@Injectable()
export class ActivityUseCase {
  private readonly port = inject(ActivityPort);

  list(): Observable<ActivityList> {
    return this.port.list();
  }

  live(itemId: string): Observable<TmuxFrame> {
    return this.port.live(itemId);
  }

  send(itemId: string, input: readonly TmuxInputPart[]): Observable<void> {
    return this.port.send(itemId, input);
  }
}
