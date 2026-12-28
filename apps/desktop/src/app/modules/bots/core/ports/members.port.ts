import type { Observable } from 'rxjs';
import type {
  Me,
  Member,
  MemberPairingRequest,
  PairingCode,
  UpdateMemberRequest,
} from '@fauve/shared';

export abstract class MembersPort {
  abstract me(): Observable<Me>;
  abstract list(): Observable<Member[]>;
  abstract create(name: string): Observable<Member>;
  abstract update(id: string, patch: UpdateMemberRequest): Observable<Member>;
  abstract remove(id: string): Observable<void>;
  abstract pair(id: string, request: MemberPairingRequest): Observable<PairingCode>;
}
