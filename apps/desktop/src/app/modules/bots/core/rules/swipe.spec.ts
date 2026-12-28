import {
  backEdgePx,
  beginSwipe,
  endSwipe,
  moveSwipe,
  replyDistancePx,
  replyMaxPx,
  replyReady,
  swipeOffset,
  type SwipeTrack,
} from '@/modules/bots/core/rules/swipe';

const at = (x: number, y = 300, time = 0) => ({ x, y, at: time });

function track(kind: 'back' | 'reply'): SwipeTrack {
  const started =
    kind === 'back'
      ? beginSwipe(at(8), { edgeOffset: 8, onMessage: false })
      : beginSwipe(at(120), { edgeOffset: 120, onMessage: true });
  if (started === null) {
    throw new Error('no swipe');
  }
  return started;
}

describe('phone swipes', () => {
  it('starts a swipe back only near the left edge, and a reply only on a message', () => {
    expect(beginSwipe(at(0), { edgeOffset: 0, onMessage: false })?.kind).toBe('back');
    expect(beginSwipe(at(backEdgePx), { edgeOffset: backEdgePx, onMessage: true })?.kind).toBe(
      'back',
    );
    expect(beginSwipe(at(60), { edgeOffset: 60, onMessage: true })?.kind).toBe('reply');
    expect(beginSwipe(at(60), { edgeOffset: 60, onMessage: false })).toBeNull();
    expect(beginSwipe(at(60), { edgeOffset: -4, onMessage: false })).toBeNull();
  });

  it('waits until the finger passed the slop before it picks an axis', () => {
    const moved = moveSwipe(track('reply'), 126, 304);
    expect(moved.state).toBe('pending');
    expect(swipeOffset(moved)).toBe(0);
  });

  it('leaves a scroll alone: a move more up or down than across, or leftward, is dropped', () => {
    expect(moveSwipe(track('reply'), 135, 330).state).toBe('dropped');
    expect(moveSwipe(track('reply'), 100, 302).state).toBe('dropped');
    const dropped = moveSwipe(track('back'), 8, 360);
    expect(moveSwipe(dropped, 200, 360).state).toBe('dropped');
    expect(endSwipe(dropped, 50, 390)).toBeNull();
  });

  it('moves the chat with the finger and goes home past a third of its width', () => {
    const swiping = moveSwipe(track('back'), 108, 302);
    expect(swiping.state).toBe('swiping');
    expect(swipeOffset(swiping)).toBe(100);
    expect(endSwipe(swiping, 1_000, 390)).toBeNull();
    expect(endSwipe(moveSwipe(swiping, 150, 302), 1_000, 390)).toBe('back');
  });

  it('goes home on a quick flick that is short of a third', () => {
    const flick = moveSwipe(track('back'), 68, 302);
    expect(endSwipe(flick, 80, 390)).toBe('back');
    expect(endSwipe(moveSwipe(track('back'), 30, 302), 5, 390)).toBeNull();
  });

  it('replies once a message slid far enough, and holds it near its limit', () => {
    const short = moveSwipe(track('reply'), 120 + replyDistancePx - 1, 302);
    expect(replyReady(short)).toBe(false);
    expect(endSwipe(short, 200, 390)).toBeNull();
    const far = moveSwipe(track('reply'), 120 + replyDistancePx, 302);
    expect(replyReady(far)).toBe(true);
    expect(endSwipe(far, 200, 390)).toBe('reply');
    const past = moveSwipe(track('reply'), 120 + replyMaxPx + 100, 302);
    expect(swipeOffset(past)).toBe(replyMaxPx + 15);
  });

  it('never goes negative when the finger comes back past its start', () => {
    const swiping = moveSwipe(track('reply'), 160, 302);
    const back = moveSwipe(swiping, 90, 302);
    expect(back.state).toBe('swiping');
    expect(swipeOffset(back)).toBe(0);
    expect(endSwipe(back, 300, 390)).toBeNull();
  });
});
