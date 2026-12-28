import { Injectable, inject } from '@angular/core';
import {
  parseMe,
  parseMember,
  parseMemberList,
  parsePairingCode,
  type Me,
  type Member,
  type MemberPairingRequest,
  type PairingCode,
  type UpdateMemberRequest,
} from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { MembersPort } from '@/modules/bots/core/ports/members.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class MembersGatewayAdapter extends MembersPort {
  private readonly endpoint = inject(GatewayEndpoint);

  me(): Observable<Me> {
    return defer(() => from(this.endpoint.get('/v1/me'))).pipe(
      map((payload) => {
        const parsed = parseMe(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The account is invalid');
        }
        return parsed.data;
      }),
    );
  }

  list(): Observable<Member[]> {
    return defer(() => from(this.endpoint.get('/v1/members'))).pipe(
      map((payload) => {
        const parsed = parseMemberList(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The member list is invalid');
        }
        return parsed.data.members;
      }),
    );
  }

  create(name: string): Observable<Member> {
    return defer(() => from(this.endpoint.post('/v1/members', { name }))).pipe(map(member));
  }

  update(id: string, patch: UpdateMemberRequest): Observable<Member> {
    return defer(() =>
      from(this.endpoint.patch(`/v1/members/${encodeURIComponent(id)}`, patch)),
    ).pipe(map(member));
  }

  remove(id: string): Observable<void> {
    return defer(() => from(this.endpoint.delete(`/v1/members/${encodeURIComponent(id)}`))).pipe(
      map(() => undefined),
    );
  }

  pair(id: string, request: MemberPairingRequest): Observable<PairingCode> {
    return defer(() =>
      from(this.endpoint.post(`/v1/members/${encodeURIComponent(id)}/pairing`, request)),
    ).pipe(
      map((payload) => {
        const parsed = parsePairingCode(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The pairing code is invalid');
        }
        return parsed.data;
      }),
    );
  }
}

function member(payload: unknown): Member {
  const parsed = parseMember(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid', 'The member is invalid');
  }
  return parsed.data;
}
