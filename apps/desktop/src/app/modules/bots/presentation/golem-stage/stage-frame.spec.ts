import { describe, expect, it } from 'vitest';
import {
  FramePace,
  apart,
  drawnByProcessor,
  easeFrame,
  farFrom,
  seenAt,
  settling,
  shiftTo,
  stageFrame,
  standIn,
  still,
} from '@/modules/bots/presentation/golem-stage/stage-frame';

const place = { x: 0.5, y: 0.4, tall: 0.6, wide: 0.9 };

describe('stageFrame', () => {
  it('stands the golem where the page wants it', () => {
    const frame = stageFrame(place, { width: 1400, height: 800 });
    expect([frame.x, frame.y]).toEqual([0.5, 0.4]);
  });

  it('steps back for a small share, and on a narrow screen that would cut the arms', () => {
    const wide = { width: 1400, height: 800 };
    const near = stageFrame(place, wide).distance;
    expect(stageFrame({ ...place, tall: 0.3 }, wide).distance).toBeCloseTo(near * 2);
    expect(stageFrame(place, { width: 390, height: 844 }).distance).toBeGreaterThan(near);
  });
});

describe('standIn', () => {
  const most = { tall: 0.54, wide: 0.6 };

  it('stands in the middle of the room, no larger than asked', () => {
    const place = standIn({ from: 0.05, to: 0.69 }, most);
    expect(place).toMatchObject({ x: 0.5, tall: 0.54, wide: 0.6 });
    expect(place.y).toBeCloseTo(0.37);
  });

  it('steps back when the words need more room, and stays visible above them', () => {
    const place = standIn({ from: 0.05, to: 0.45 }, most);
    expect(place.tall).toBeCloseTo(0.4);
    expect(place.y).toBeCloseTo(0.25);
    expect(standIn({ from: 0.05, to: 0.06 }, most)).toMatchObject({ tall: 0.18, y: 0.14 });
  });
});

describe('easeFrame', () => {
  const from = { x: 0, y: 0, distance: 10 };
  const to = { x: 1, y: 1, distance: 20 };

  it('moves part of the way, and all of it when motion is reduced', () => {
    const step = easeFrame(from, to, 0.05);
    expect(step.x).toBeGreaterThan(0);
    expect(step.x).toBeLessThan(1);
    expect(easeFrame(from, to, 1)).toEqual(to);
  });
});

describe('drawnByProcessor', () => {
  it('tells a graphics card from a processor that imitates one', () => {
    expect(drawnByProcessor('ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified)')).toBe(
      false,
    );
    expect(drawnByProcessor('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader)')).toBe(
      true,
    );
    expect(drawnByProcessor('Microsoft Basic Render Driver')).toBe(true);
  });
});

describe('a golem that glides', () => {
  const size = { width: 430, height: 932 };
  const home = { x: 0.5, y: 0.36, distance: 16.8 };
  const talk = { x: 0.5, y: 0.13, distance: 35.5 };
  const seen = (at: { x: number; y: number; distance: number }) => [at.x, at.y, at.distance];

  it('starts exactly where the owner saw it, whatever it is drawn for', () => {
    for (const [from, to] of [
      [home, talk],
      [talk, home],
      [{ x: 0.2, y: 0.8, distance: 9 }, home],
    ] as const) {
      const shift = shiftTo(from, to, size);
      seen(seenAt(to, shift, size)).forEach((value, index) =>
        expect(value).toBeCloseTo(seen(from)[index] ?? NaN, 9),
      );
    }
    expect(shiftTo(home, home, size)).toEqual(still);
  });

  it('changes its mind on the way without a jump', () => {
    const half = settling(shiftTo(home, talk, size), 0.5);
    const now = seenAt(talk, half, size);
    expect(now.y).toBeGreaterThan(talk.y);
    expect(now.y).toBeLessThan(home.y);
    const back = shiftTo(now, home, size);
    expect(seenAt(home, back, size).y).toBeCloseTo(now.y, 9);
    expect(settling(back, 1).scale).toBe(1);
  });

  it('is for another view, not for a line of words more or less', () => {
    expect(farFrom(home, talk)).toBe(true);
    expect(farFrom(home, { ...home, y: 0.34, distance: 17.4 })).toBe(false);
    expect(apart(home, home)).toBe(0);
  });
});

describe('FramePace', () => {
  const run = (pace: FramePace, frames: number, delta: number): number => {
    let sized = 0;
    for (let frame = 0; frame < frames; frame += 1) if (pace.adapts(delta)) sized += 1;
    return sized;
  };

  it('draws fewer pixels after a while of slow frames, down to a floor, when it helps', () => {
    const pace = new FramePace();
    expect(run(pace, 44, 0.05)).toBe(0);
    expect(pace.adapts(0.05)).toBe(true);
    expect(pace.scale).toBeCloseTo(0.8);
    run(pace, 45, 0.045);
    run(pace, 45, 0.04);
    run(pace, 1000, 0.035);
    expect(pace.scale).toBe(0.5);
  });

  it('gives the pixels back when they were not the reason, as on a phone that saves its battery', () => {
    const pace = new FramePace();
    expect(run(pace, 1000, 1 / 30)).toBe(5);
    expect(pace.scale).toBe(1);
  });

  it('keeps what helped, whenever the page has a hiccup', () => {
    for (let at = 0; at < 400; at += 5) {
      const pace = new FramePace();
      for (let frame = 0; frame < 1500; frame += 1) {
        const opening = frame % 400 >= at && frame % 400 < at + 10 ? 0.05 : 0;
        pace.adapts(0.024 + 0.016 * pace.scale ** 2 + opening);
      }
      expect(pace.scale).toBe(0.5);
    }
  });

  it('gives the pixels back all the same when a battery saver starts with a hiccup', () => {
    const pace = new FramePace();
    run(pace, 10, 0.09);
    run(pace, 1000, 1 / 30);
    expect(pace.scale).toBe(1);
  });

  it('keeps fewer pixels on a machine that slows down as it heats', () => {
    const pace = new FramePace();
    for (let frame = 0; frame < 9000; frame += 1) {
      pace.adapts((0.024 + 0.016 * pace.scale ** 2) * (1 + (0.4 * frame) / 9000));
    }
    expect(pace.scale).toBe(0.5);
  });

  it('starts from nothing when the machine keeps up again after a long slow time', () => {
    const pace = new FramePace();
    run(pace, 5000, 1 / 30);
    run(pace, 600, 1 / 60);
    expect(run(pace, 44, 0.05)).toBe(0);
    expect(run(pace, 1, 0.05)).toBe(1);
  });

  it('forgives a hiccup and ignores a page that slept', () => {
    const pace = new FramePace();
    for (let frame = 0; frame < 600; frame += 1) pace.adapts(frame % 3 === 0 ? 0.05 : 0.016);
    run(pace, 100, 4);
    expect(pace.scale).toBe(1);
  });

  it('gets sharp again once the machine has cooled down, each time after a longer wait', () => {
    const pace = new FramePace();
    run(pace, 45, 0.05);
    run(pace, 599, 1 / 60);
    expect(pace.scale).toBeCloseTo(0.8);
    run(pace, 1, 1 / 60);
    expect(pace.scale).toBe(1);
    run(pace, 45, 0.05);
    run(pace, 1199, 1 / 60);
    expect(pace.scale).toBeCloseTo(0.8);
    run(pace, 1, 1 / 60);
    expect(pace.scale).toBe(1);
  });
});
