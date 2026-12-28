import { describe, expect, it } from 'vitest';
import { bodyPart, Play } from './play';

const frame = 1 / 60;

function wait(play: Play, seconds: number, each?: (at: number) => void, calm = false): void {
  for (let at = 0; at < seconds; at += frame) {
    each?.(at);
    play.step(frame, calm);
  }
}

describe('Play', () => {
  it('rests until somebody touches the golem', () => {
    const play = new Play();
    wait(play, 1);
    expect(play.moving).toBe(false);
    expect(play.face).toBeNull();
  });

  it.each([30, 59.94, 60.01, 120, 144, 240])('moves the same at %s pictures a second', (rate) => {
    const play = new Play();
    play.touch('side', false);
    const turns: number[] = [];
    let time = 0;
    for (; play.moving && time < 9; time += 1 / rate) {
      play.step(1 / rate, false);
      turns.push(play.turn);
    }
    expect(time).toBeGreaterThan(2.2);
    expect(time).toBeLessThan(2.9);
    expect(Math.max(...turns)).toBeCloseTo(2.02, 1);
  });

  it('turns evenly when the clock of the screen trembles', () => {
    const play = new Play();
    play.touch('side', false);
    const paces: number[] = [];
    for (let picture = 0; picture < 12; picture += 1) {
      const real = 1 / 60 + (picture % 2 === 0 ? 1 : -1) * 1e-4;
      const { turn } = play;
      play.step(real, false);
      paces.push((play.turn - turn) / real);
    }
    paces.slice(1).forEach((pace, index) => {
      expect(Math.abs(pace / (paces[index] ?? pace) - 1)).toBeLessThan(0.15);
    });
  });

  it('turns with the hand, then faces its owner again', () => {
    const play = new Play();
    play.grab();
    play.drag(1.2, 0);
    wait(play, 0.5);
    expect(play.turn).toBeCloseTo(1.2, 1);
    expect(play.moving).toBe(true);
    play.release();
    wait(play, 4);
    expect(play.turn).toBe(0);
    expect(play.moving).toBe(false);
  });

  it('starts from where it is when it is taken again on the way back', () => {
    const play = new Play();
    play.grab();
    play.drag(2, 0);
    wait(play, 0.5);
    play.release();
    wait(play, 0.1);
    const { turn } = play;
    expect(turn).toBeGreaterThan(0.2);
    play.grab();
    play.step(frame, false);
    expect(play.turn).toBeCloseTo(turn, 2);
  });

  it('comes off the ground, never higher than its place allows, and falls back', () => {
    const play = new Play();
    play.grab();
    play.drag(0, 50);
    wait(play, 1);
    expect(play.lift).toBeGreaterThan(0.6);
    expect(play.lift).toBeLessThanOrEqual(0.7);
    expect(play.face).toBe('wide');
    play.release();
    let flat = 0;
    wait(play, 4, () => (flat = Math.max(flat, play.squash.at)));
    expect(flat).toBeGreaterThan(0.03);
    expect(play.lift).toBe(0);
    expect(play.moving).toBe(false);
  });

  it('is pressed to the ground without going through it', () => {
    const play = new Play();
    play.grab();
    play.drag(0, -50);
    wait(play, 1);
    expect(play.squash.at).toBeGreaterThan(0.1);
    expect(play.squash.at).toBeLessThan(0.3);
    expect(play.lift).toBeLessThan(0.001);
  });

  it('gets dizzy when it is turned too long, and gets over it', () => {
    const play = new Play();
    play.grab();
    wait(play, 1.5, (at) => play.drag(at * 14, 0));
    expect(play.dizzy).toBeGreaterThan(0);
    expect(play.face).toBe('wondering');
    play.release();
    wait(play, 8);
    expect(play.dizzy).toBe(0);
    expect(play.moving).toBe(false);
  });

  it('keeps its head for one quick turn', () => {
    const play = new Play();
    play.grab();
    wait(play, 0.5, (at) => play.drag(at * 12, 0));
    play.release();
    let dizzy = false;
    wait(play, 4, () => (dizzy ||= play.dizzy > 0));
    expect(dizzy).toBe(false);
  });

  it('answers with the hand that was touched', () => {
    const play = new Play();
    expect(play.touch('left hand', false)).toBe(false);
    wait(play, 0.5);
    expect(play.left.at).toBeGreaterThan(1.5);
    expect(play.right.at).toBe(0);
    expect(play.face).toBe('happy');
    wait(play, 4);
    expect(play.moving).toBe(false);
  });

  it.each(['head', 'belly', 'side', 'foot'] as const)('likes its %s touched', (part) => {
    const play = new Play();
    expect(play.touch(part, false)).toBe(true);
    expect(play.moving).toBe(true);
    wait(play, 6);
    expect(play.moving).toBe(false);
  });

  it('leans back from a finger in the face', () => {
    const play = new Play();
    expect(play.touch('face', false)).toBe(false);
    wait(play, 0.1);
    expect(play.lean.at).toBeLessThan(-0.05);
    expect(play.face).toBe('wide');
  });

  it('turns only as far as the hand for an owner who wants less motion', () => {
    const play = new Play();
    play.touch('side', true);
    play.touch('foot', true);
    play.step(frame, true);
    expect(play.turn).toBe(0);
    play.grab();
    play.drag(0.8, 3);
    play.step(frame, true);
    expect(play.turn).toBe(0.8);
    expect(play.lift).toBe(0);
    play.release();
    play.step(frame, true);
    expect(play.turn).toBe(0);
    expect(play.moving).toBe(false);
  });
});

describe('bodyPart', () => {
  it.each([
    ['the top', [0, 0.95, 0.2], 'head'],
    ['between the eyes', [0, 0.1, 0.99], 'face'],
    ['under the face', [0.1, -0.6, 0.79], 'belly'],
    ['a cheek', [0.9, 0.1, 0.42], 'side'],
    ['the back', [0, 0.1, -0.99], 'side'],
    ['low on the back', [0, -0.6, -0.8], 'side'],
  ] as const)('finds %s', (_, [x, y, z], part) => {
    expect(bodyPart({ x, y, z })).toBe(part);
  });
});
