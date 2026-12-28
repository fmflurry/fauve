import { Injectable, inject } from '@angular/core';
import type {
  Me,
  Member,
  MemberPairingRequest,
  PairingCode,
  UpdateMemberRequest,
} from '@fauve/shared';
import type { Observable } from 'rxjs';
import { MembersPort } from '@/modules/bots/core/ports/members.port';

@Injectable()
export class MembersUseCase {
  private readonly port = inject(MembersPort);

  me(): Observable<Me> {
    return this.port.me();
  }

  list(): Observable<Member[]> {
    return this.port.list();
  }

  create(name: string): Observable<Member> {
    return this.port.create(name);
  }

  update(id: string, patch: UpdateMemberRequest): Observable<Member> {
    return this.port.update(id, patch);
  }

  remove(id: string): Observable<void> {
    return this.port.remove(id);
  }

  pair(id: string, request: MemberPairingRequest): Observable<PairingCode> {
    return this.port.pair(id, request);
  }
}
