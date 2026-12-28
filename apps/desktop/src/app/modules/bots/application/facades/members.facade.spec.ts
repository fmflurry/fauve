import { TestBed } from '@angular/core/testing';
import type { Me, Member, PairingCode, UpdateMemberRequest } from '@fauve/shared';
import { Observable, Subject, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { MembersFacade } from '@/modules/bots/application/facades/members.facade';
import { MembersUseCase } from '@/modules/bots/application/use-cases/members.use-case';

const at = '2026-11-30T10:00:00.000Z';
const ownerId = '00000000-0000-4000-8000-000000000001';
const annaId = '00000000-0000-4000-8000-000000000002';

const me: Me = {
  member: { id: ownerId, name: 'Camille', owner: true },
  deviceId: '00000000-0000-4000-8000-0000000000d1',
  hostDevice: true,
  permissions: [],
};

function member(id: string, name: string, owner = false): Member {
  return {
    id,
    name,
    owner,
    permissions: [],
    golemIds: [],
    createdAt: at,
    disabledAt: null,
    devices: [],
  };
}

class FakeMembers {
  listed: Member[] = [member(ownerId, 'Camille', true), member(annaId, 'Anna')];
  listReply: Observable<Member[]> | null = null;
  failList = false;
  reads = 0;
  me(): Observable<Me> {
    return of(me);
  }
  list(): Observable<Member[]> {
    this.reads += 1;
    if (this.listReply !== null) {
      return this.listReply;
    }
    return this.failList ? throwError(() => new Error('Gateway unavailable')) : of(this.listed);
  }
  create(name: string): Observable<Member> {
    return of(member('00000000-0000-4000-8000-000000000003', name));
  }
  update(id: string, patch: UpdateMemberRequest): Observable<Member> {
    const found = this.listed.find((entry) => entry.id === id) ?? member(id, 'Unknown');
    return of({ ...found, ...patch, permissions: patch.permissions ?? found.permissions });
  }
  pair(): Observable<PairingCode> {
    return of({ code: 'ABCD2345', expiresAt: at, name: 'Phone', platform: 'ios' });
  }
}

function setup(): { facade: MembersFacade; members: FakeMembers } {
  const members = new FakeMembers();
  TestBed.configureTestingModule({
    providers: [MembersFacade, { provide: MembersUseCase, useValue: members }],
  });
  return { facade: TestBed.inject(MembersFacade), members };
}

describe('MembersFacade', () => {
  it('reads who this device is, then the members an owner manages, into its store', () => {
    const { facade } = setup();

    facade.load();

    expect(facade.owner()).toBe(true);
    expect(facade.hostDevice()).toBe(true);
    expect(facade.members().map((entry) => entry.name)).toEqual(['Anna']);
    expect(facade.store.get('ME')().status).toBe('Success');
    expect(facade.store.get('MEMBERS')().status).toBe('Success');
  });

  it("shows a saved member's answer at once, without another read", () => {
    const { facade, members } = setup();
    facade.load();

    facade.setDisabled(member(annaId, 'Anna'), true);

    expect(members.reads).toBe(1);
    expect(facade.members()[0]?.disabledAt).toBeNull();
    expect(facade.busy()).toBe(false);
  });

  it('keeps the members on screen when they cannot be read again', () => {
    const { facade, members } = setup();
    facade.load();
    members.failList = true;

    facade.create('Bob');

    expect(facade.members().map((entry) => entry.name)).toEqual(['Anna']);
    expect(facade.error()).toBe('Gateway unavailable');
  });

  it('forgets the old server at once and drops its late reply', () => {
    const { facade, members } = setup();
    const late = new Subject<Member[]>();
    members.listReply = late;
    facade.load();

    members.listReply = null;
    members.listed = [member(ownerId, 'Camille', true)];
    facade.reload();
    late.next([member(ownerId, 'Camille', true), member(annaId, 'Anna')]);

    expect(facade.members()).toEqual([]);
    expect(facade.store.get('MEMBERS')().data).toEqual(members.listed);
  });
});
