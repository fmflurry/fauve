import { describe, expect, it } from 'vitest';
import { golemSpot } from '@/modules/bots/presentation/companion/companion-stand';

const at = { act: 'home', side: 'none', phone: false, room: null } as const;
const room = { left: 0.02, right: 0.26, top: 0.08, bottom: 0.6 };

describe('golemSpot', () => {
  it('stands in the middle at home, above the words', () => {
    const spot = golemSpot({ ...at, room: { ...room, bottom: 0.6 } });
    expect(spot.x).toBe(0.5);
    expect(spot.y + spot.tall / 2).toBeLessThanOrEqual(0.6 + 1e-9);
  });

  it('leaves the top of the home screen free for an update prompt', () => {
    const belowPrompt = { ...room, top: 0.34, bottom: 0.68 };
    for (const phone of [false, true]) {
      const spot = golemSpot({ ...at, phone, room: belowPrompt });
      expect(spot.y - spot.tall / 2).toBeGreaterThanOrEqual(belowPrompt.top);
      expect(spot.y + spot.tall / 2).toBeLessThanOrEqual(belowPrompt.bottom);
    }
  });

  it('steps aside for a place, inside the room that is left to it', () => {
    const spot = golemSpot({ ...at, side: 'place', room });
    expect(spot.x).toBeCloseTo(0.14);
    expect(spot.wide).toBeCloseTo(0.24);
    expect(spot.y - spot.tall / 2).toBeGreaterThanOrEqual(room.top);
    expect(spot.y + spot.tall / 2).toBeLessThanOrEqual(room.bottom);
  });

  it('keeps the hands inside the channel column throughout the turn', () => {
    const spot = golemSpot({ ...at, side: 'place', room, channel: true });
    expect(spot.x).toBeCloseTo((room.left + room.right) / 2);
    expect(spot.wide).toBeLessThan(room.right - room.left);
  });

  it('fits in the header of a place on a phone', () => {
    const header = { left: 0.02, right: 0.26, top: 0.07, bottom: 0.19 };
    const spot = golemSpot({ ...at, phone: true, side: 'place', room: header });
    expect(spot.tall).toBeLessThan(0.12);
    expect(spot.y).toBeCloseTo(0.13);
    expect(golemSpot({ ...at, phone: true, side: 'place' })).toEqual(spot);
  });

  it('leaves room for one line of activity above the phone conversation', () => {
    const spot = golemSpot({ ...at, phone: true, side: 'talk' });
    expect(spot.y - spot.tall / 2).toBeGreaterThan(0);
    expect(spot.y + spot.tall / 2).toBeLessThan(0.135);
  });

  it('fits the preview beside the selectors or above the phone sheet', () => {
    const desktop = { left: 0, right: 0.4, top: 0, bottom: 1 };
    const phone = { left: 0, right: 1, top: 0, bottom: 0.23 };
    for (const near of [false, true]) {
      const beside = golemSpot({ ...at, act: 'forge', room: desktop, near });
      expect(beside.x).toBeCloseTo(desktop.right / 2);
      expect(beside.wide).toBeLessThanOrEqual(desktop.right);
      const above = golemSpot({ ...at, act: 'forge', room: phone, phone: true, near });
      expect(above.y).toBeCloseTo(phone.bottom / 2);
      expect(above.tall).toBeLessThanOrEqual(phone.bottom);
    }
  });

  it('comes closer while the owner works on its face', () => {
    for (const phone of [false, true]) {
      const whole = golemSpot({ ...at, act: 'forge', phone });
      expect(golemSpot({ ...at, act: 'forge', phone, near: true }).tall).toBeGreaterThan(
        whole.tall,
      );
    }
  });

  it('stands beside what it has in hand as beside a place', () => {
    const work = golemSpot({ ...at, side: 'work', room });
    expect(work).toEqual(golemSpot({ ...at, side: 'place', room }));
  });

  it('leaves room on a phone for the telephone and its sound', () => {
    const quiet = golemSpot({ ...at, phone: true });
    const called = golemSpot({ ...at, phone: true, call: true });
    expect(called.wide).toBeLessThan(quiet.wide);
    expect(called.x).toBeLessThan(quiet.x);
    expect(golemSpot({ ...at, call: true })).toEqual(golemSpot(at));
  });
});
