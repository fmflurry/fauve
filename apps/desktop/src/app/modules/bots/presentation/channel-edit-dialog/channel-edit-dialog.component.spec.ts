import { TestBed } from '@angular/core/testing';
import { channelParticipantsMax, type Bot, type Channel } from '@fauve/shared';
import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { ChannelsFacade } from '@/modules/bots/application/facades/channels.facade';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { ChannelsUseCase } from '@/modules/bots/application/use-cases/channels.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { ChannelsPort } from '@/modules/bots/core/ports/channels.port';
import { ChannelEditDialog } from '@/modules/bots/presentation/channel-edit-dialog/channel-edit-dialog.component';

const at = '2026-12-02T10:00:00.000Z';

function channel(participants: string[]): Channel {
  return {
    id: 'c1',
    title: 'Crew',
    state: 'active',
    bearerId: 'b0',
    participants,
    boardId: 'shop',
    cardId: null,
    project: true,
    cardTitle: null,
    running: false,
    working: [],
    messageCount: 0,
    createdAt: at,
    updatedAt: at,
    messages: [],
  };
}

const golem = (id: string): Bot => ({ id, name: id.toUpperCase() }) as Bot;

function mount(participants: string[], golems: Bot[], refusal: Error | null = null) {
  TestBed.configureTestingModule({
    imports: [ChannelEditDialog],
    providers: [
      ChannelsFacade,
      ChannelsUseCase,
      ChannelChanges,
      {
        provide: ChannelsPort,
        useValue: {
          get: () => of(channel(participants)),
          list: () => of([]),
          update: () => (refusal === null ? of(channel(participants)) : throwError(() => refusal)),
        },
      },
    ],
  });
  const facade = TestBed.inject(ChannelsFacade);
  facade.open('c1');
  facade.startEdit();
  const fixture = TestBed.createComponent(ChannelEditDialog);
  fixture.componentRef.setInput('golems', golems);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const boxes = () => [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  return { fixture, facade, host, boxes };
}

describe('ChannelEditDialog', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('locks every unpicked golem once the channel is full, and frees one when one leaves', () => {
    const inside = Array.from({ length: channelParticipantsMax }, (_, index) => `b${index}`);
    const { fixture, host, boxes } = mount(inside, [...inside, 'extra'].map(golem));

    expect(host.querySelector('.count')?.textContent?.trim()).toBe(
      `${channelParticipantsMax} / ${channelParticipantsMax}`,
    );
    expect(boxes().at(-1)?.disabled).toBe(true);
    expect(host.textContent).toContain(`A channel holds at most ${channelParticipantsMax} agents.`);

    boxes()[1]?.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(boxes().at(-1)?.disabled).toBe(false);
  });

  it('lists a deleted participant so it can be taken out', () => {
    const { host } = mount(['b0', 'gone'], [golem('b0'), golem('g2')]);
    expect([...host.querySelectorAll('.name')].map((entry) => entry.textContent?.trim())).toEqual([
      'B0',
      'G2',
      'Deleted agent',
    ]);
  });

  it("shows the gateway's refusal in the dialog and stays open", () => {
    const { fixture, facade, host, boxes } = mount(
      ['b0'],
      [golem('b0'), golem('shared')],
      new GatewayRequestError(
        'sealed_golem',
        'An agent shared with a member cannot join a channel',
      ),
    );
    boxes()[1]?.dispatchEvent(new Event('change'));
    host.querySelector('form')?.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(host.querySelector('[role="alert"]')?.textContent).toContain('shared with a member');
    expect(facade.editDraft()).not.toBeNull();
  });
});
