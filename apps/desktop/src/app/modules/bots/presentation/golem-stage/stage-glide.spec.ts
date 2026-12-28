import { describe, expect, it, vi } from 'vitest';
import { still } from '@/modules/bots/presentation/golem-stage/stage-frame';
import { Glide } from '@/modules/bots/presentation/golem-stage/stage-glide';

// The test browser animates nothing, so the clock of each animation is set by hand.
describe('Glide', () => {
  function onCanvas() {
    const moves: {
      frames: { transform: string }[];
      progress: number | null;
      cancelled: boolean;
    }[] = [];
    const canvas = {
      animate: vi.fn((frames: { transform: string }[]) => {
        const move = { frames, progress: 0 as number | null, cancelled: false };
        moves.push(move);
        return {
          effect: { getComputedTiming: () => ({ progress: move.progress }) },
          cancel: () => (move.cancelled = true),
        };
      }),
    };
    return { glide: new Glide(canvas as unknown as HTMLElement), moves };
  }

  it('moves the canvas by its transform alone, from where it was seen to its place', () => {
    const { glide, moves } = onCanvas();
    expect(glide.shift.scale).toBe(1);
    glide.start({ x: 40, y: -20, scale: 2 });
    expect(moves[0]?.frames).toEqual([
      { transform: 'translate(40px, -20px) scale(2)' },
      { transform: 'translate(0px, 0px) scale(1)' },
    ]);
    expect(glide.shift).toEqual({ x: 40, y: -20, scale: 2 });
  });

  it('tells where it is on the way, and starts again from there', () => {
    const { glide, moves } = onCanvas();
    glide.start({ x: 40, y: -20, scale: 2 });
    if (moves[0]) moves[0].progress = 0.75;
    expect(glide.shift).toEqual({ x: 10, y: -5, scale: 1.25 });
    glide.start(glide.shift);
    expect(moves[0]?.cancelled).toBe(true);
    expect(moves[1]?.frames[0]).toEqual({ transform: 'translate(10px, -5px) scale(1.25)' });
  });

  it('is in its place once the animation is over', () => {
    const { glide, moves } = onCanvas();
    glide.start({ x: 40, y: 20, scale: 2 });
    if (moves[0]) moves[0].progress = null;
    expect(glide.shift).toEqual(still);
  });
});
