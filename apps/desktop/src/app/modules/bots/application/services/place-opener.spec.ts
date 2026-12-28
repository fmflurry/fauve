import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { PlaceOpener } from '@/modules/bots/application/services/place-opener';
import { MessageTarget } from '@/modules/bots/core/rules/message-target';

describe('PlaceOpener', () => {
  const navigate = vi.fn(() => Promise.resolve(true));
  const router = { navigate, url: '/' };
  const selectBot = vi.fn();
  const clearFilter = vi.fn();
  const greets = vi.fn((botId: string) => botId === 'companion');
  let opener: PlaceOpener;
  let target: MessageTarget;

  beforeEach(() => {
    vi.clearAllMocks();
    router.url = '/';
    TestBed.configureTestingModule({
      providers: [
        PlaceOpener,
        { provide: CompanionFacade, useValue: { greets } },
        { provide: Router, useValue: router },
        { provide: BotsFacade, useValue: { selectBot } },
        { provide: SessionsFacade, useValue: { clearFilter } },
      ],
    });
    opener = TestBed.inject(PlaceOpener);
    target = TestBed.inject(MessageTarget);
  });

  it('opens a card on its board', () => {
    opener.open({ kind: 'card', placeId: 'board', id: 'card' });
    expect(navigate).toHaveBeenCalledWith(['/boards', 'board'], {
      queryParams: { cardId: 'card' },
    });
    expect(target.wanted()).toBeNull();
  });

  it('reveals a hit in the current thread without remounting its transcript', () => {
    router.url = '/threads/t1';
    opener.open({ kind: 'channel', placeId: 't1', id: 'm1' });
    expect(navigate).not.toHaveBeenCalled();
    expect(target.wanted()).toEqual({ kind: 'channel', placeId: 't1', id: 'm1' });
  });

  it('opens a channel on the message', () => {
    opener.open({ kind: 'channel', placeId: 'channel', id: 'message' });
    expect(navigate).toHaveBeenCalledWith(['/channels', 'channel']);
    expect(target.wanted()).toEqual({ kind: 'channel', placeId: 'channel', id: 'message' });
  });

  it('shows every session of the golem before looking for the message', async () => {
    opener.open({ kind: 'chat', placeId: 'golem', id: 'message' });
    await Promise.resolve();
    expect(clearFilter).toHaveBeenCalledOnce();
    expect(selectBot).toHaveBeenCalledWith('golem');
    expect(target.wanted()?.id).toBe('message');
  });

  it('leaves the chat of the companion to the companion', async () => {
    opener.open({ kind: 'chat', placeId: 'companion', id: 'message' });
    await Promise.resolve();
    expect(greets).toHaveBeenCalledWith('companion');
    expect(selectBot).not.toHaveBeenCalled();
    expect(target.wanted()?.id).toBe('message');
  });

  it('forgets the last message when the next place has none', () => {
    opener.open({ kind: 'chat', placeId: 'golem', id: 'message' });
    opener.open({ kind: 'chat', placeId: 'golem', id: null });
    expect(target.wanted()).toBeNull();
  });
});
