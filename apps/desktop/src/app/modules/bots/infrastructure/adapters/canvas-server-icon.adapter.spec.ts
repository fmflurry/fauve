import { serverIconMaxLength } from '@fauve/shared';
import {
  centerSquare,
  firstFitting,
} from '@/modules/bots/infrastructure/adapters/canvas-server-icon.adapter';

describe('centerSquare', () => {
  it('takes the middle of a wide or tall picture, and all of a square one', () => {
    expect(centerSquare(400, 200)).toEqual({ x: 100, y: 0, side: 200 });
    expect(centerSquare(120, 300)).toEqual({ x: 0, y: 90, side: 120 });
    expect(centerSquare(64, 64)).toEqual({ x: 0, y: 0, side: 64 });
  });
});

describe('firstFitting', () => {
  const sized = (type: string, length: number) => {
    const prefix = `data:${type};base64,`;
    return prefix + 'A'.repeat(length - prefix.length);
  };

  it('keeps the WebP when the browser writes one that fits', () => {
    const tried: string[] = [];
    const icon = firstFitting((type, quality) => {
      tried.push(`${type} ${quality}`);
      return sized(type, 9_000);
    });
    expect(icon?.startsWith('data:image/webp;base64,')).toBe(true);
    expect(tried).toEqual(['image/webp 0.85']);
  });

  it('falls back to JPEG when WebP comes back as a PNG too large to send', () => {
    const tried: string[] = [];
    const icon = firstFitting((type, quality) => {
      tried.push(`${type} ${quality}`);
      if (type === 'image/webp') {
        return sized('image/png', serverIconMaxLength + 1);
      }
      return sized(type, quality > 0.7 ? serverIconMaxLength + 1 : serverIconMaxLength);
    });
    expect(icon?.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(icon?.length).toBe(serverIconMaxLength);
    expect(tried).toEqual(['image/webp 0.85', 'image/jpeg 0.85', 'image/jpeg 0.7']);
  });

  it('gives up when nothing fits or the canvas cannot encode', () => {
    expect(firstFitting((type) => sized(type, serverIconMaxLength + 1))).toBeNull();
    expect(firstFitting(() => 'data:,')).toBeNull();
  });
});
