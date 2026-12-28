import { Injectable, inject } from '@angular/core';
import type { ApprovalDecisionName } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { DecideApprovalPort } from '@/modules/bots/core/ports/decide-approval.port';

@Injectable()
export class DecideApprovalUseCase {
  private readonly port = inject(DecideApprovalPort);

  execute(approvalId: string, decision: ApprovalDecisionName): Observable<void> {
    return this.port.decide(approvalId, decision);
  }
}
