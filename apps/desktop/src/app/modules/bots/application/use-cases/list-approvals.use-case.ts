import { Injectable, inject } from '@angular/core';
import type { Approval } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { ListApprovalsPort } from '@/modules/bots/core/ports/list-approvals.port';

@Injectable()
export class ListApprovalsUseCase {
  private readonly port = inject(ListApprovalsPort);

  execute(botId?: string): Observable<Approval[]> {
    return this.port.listPending(botId);
  }
}
