import type { ApprovalDecisionName } from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class DecideApprovalPort {
  abstract decide(approvalId: string, decision: ApprovalDecisionName): Observable<void>;
}
