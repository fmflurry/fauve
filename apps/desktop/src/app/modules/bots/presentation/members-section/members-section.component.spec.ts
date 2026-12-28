import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import {
  doctorGolemId,
  ownerMemberId,
  type Me,
  type Member,
  type UpdateMemberRequest,
} from '@fauve/shared';
import { of, type Observable } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { MembersFacade } from '@/modules/bots/application/facades/members.facade';
import { MembersUseCase } from '@/modules/bots/application/use-cases/members.use-case';
import { MembersSection } from '@/modules/bots/presentation/members-section/members-section.component';
import { GatewayConnection } from '@/connection/gateway-connection';

const golemId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const memberId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const at = '2026-11-23T10:00:00.000Z';

const ana: Member = {
  id: memberId,
  name: 'Ana',
  owner: false,
  permissions: [],
  golemIds: [],
  createdAt: at,
  disabledAt: null,
  devices: [],
};

const ownerMe: Me = {
  member: { id: ownerMemberId, name: 'Owner', owner: true },
  deviceId: '00000000-0000-4000-8000-000000000001',
  hostDevice: true,
  permissions: ['golems.chat', 'golems.configure', 'computers.control', 'agents.manage'],
};

class FakeMembers {
  me$: Me = ownerMe;
  members: Member[] = [ana];
  readonly updates: { id: string; patch: UpdateMemberRequest }[] = [];

  me(): Observable<Me> {
    return of(this.me$);
  }
  list(): Observable<Member[]> {
    return of(this.members);
  }
  update(id: string, patch: UpdateMemberRequest): Observable<Member> {
    this.updates.push({ id, patch });
    const current = this.members.find((member) => member.id === id) ?? ana;
    return of({
      ...current,
      ...(patch.permissions === undefined ? {} : { permissions: patch.permissions }),
      ...(patch.golemIds === undefined ? {} : { golemIds: patch.golemIds }),
    });
  }
}

function render(fake: FakeMembers): ComponentFixture<MembersSection> {
  TestBed.configureTestingModule({
    imports: [MembersSection],
    providers: [
      MembersFacade,
      { provide: MembersUseCase, useValue: fake },
      { provide: GatewayConnection, useValue: { activeId: signal('server-1') } },
      { provide: CompanionFacade, useValue: { id: () => 'moss' } },
      {
        provide: BotsFacade,
        useValue: {
          bots: signal([
            { id: golemId, name: 'Nimbus' },
            { id: doctorGolemId, name: 'Docteur Golem' },
            { id: 'moss', name: 'Moss' },
          ]),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(MembersSection);
  fixture.detectChanges();
  TestBed.tick();
  fixture.detectChanges();
  return fixture;
}

function box(fixture: ComponentFixture<MembersSection>, selector: string): HTMLInputElement {
  const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
    `${selector} input`,
  );
  if (input === null) {
    throw new Error(`no ${selector}`);
  }
  return input;
}

describe('MembersSection', () => {
  it('warns the owner, lists members, and never offers Docteur Golem', () => {
    const fixture = render(new FakeMembers());
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('[data-members-warning]')).not.toBeNull();
    expect(page.querySelector(`[data-member="${memberId}"]`)?.textContent).toContain('Ana');
    expect(page.querySelector(`[data-golem="${golemId}"]`)).not.toBeNull();
    expect(page.querySelector(`[data-golem="${doctorGolemId}"]`)).toBeNull();
  });

  it('asks before a grant that hands over the owner account, and sends it only once confirmed', () => {
    const fake = new FakeMembers();
    const fixture = render(fake);
    const input = box(fixture, '[data-permission="golems.chat"]');
    input.checked = true;
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('[data-pending-grant]')).not.toBeNull();
    expect(fake.updates).toEqual([]);
    const give = [...page.querySelectorAll<HTMLButtonElement>('[data-pending-grant] button')].find(
      (button) => button.textContent?.includes('Give access'),
    );
    give?.click();
    fixture.detectChanges();
    expect(fake.updates).toEqual([
      { id: memberId, patch: { permissions: ['golems.chat'], acknowledgeHostAccess: true } },
    ]);
    expect(page.querySelector('[data-pending-grant]')).toBeNull();
  });

  it('sends computer control at once, since it reaches only their own computers', () => {
    const fake = new FakeMembers();
    const fixture = render(fake);
    const input = box(fixture, '[data-permission="computers.control"]');
    input.checked = true;
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(fake.updates).toEqual([{ id: memberId, patch: { permissions: ['computers.control'] } }]);
  });

  it('shows a member only who they are, with no member list', () => {
    const fake = new FakeMembers();
    fake.me$ = {
      member: { id: memberId, name: 'Ana', owner: false },
      deviceId: '22222222-2222-4222-8222-222222222222',
      hostDevice: false,
      permissions: [],
    };
    const fixture = render(fake);
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('[data-member-self]')?.textContent).toContain('Ana');
    expect(page.querySelector('[data-members-warning]')).toBeNull();
    expect(page.querySelector(`[data-member="${memberId}"]`)).toBeNull();
  });

  it('puts the box back when the owner cancels a grant', () => {
    const fake = new FakeMembers();
    const fixture = render(fake);
    const input = box(fixture, '[data-permission="golems.chat"]');
    input.checked = true;
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(box(fixture, '[data-permission="golems.configure"]').disabled).toBe(true);
    const page = fixture.nativeElement as HTMLElement;
    [...page.querySelectorAll<HTMLButtonElement>('[data-pending-grant] button')]
      .find((button) => button.textContent?.includes('Cancel'))
      ?.click();
    fixture.detectChanges();
    expect(box(fixture, '[data-permission="golems.chat"]').checked).toBe(false);
    expect(fake.updates).toEqual([]);
  });
});
