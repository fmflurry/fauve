import { describe, expect, it } from 'vitest';
import { chosenImageSize, shownImageSize, toggledImageSize } from './image-size';

describe('image size', () => {
  it('uses the size the owner picked for that image, else the device preference', () => {
    const picked = new Map([['a', 'full' as const]]);
    expect(chosenImageSize(picked, 'a', 'small')).toBe('full');
    expect(chosenImageSize(picked, 'b', 'small')).toBe('small');
    expect(chosenImageSize(picked, 'b', 'hidden')).toBe('hidden');
  });

  it('shows a hidden image at the preferred size, small when the preference hides images', () => {
    expect(shownImageSize('full')).toBe('full');
    expect(shownImageSize('small')).toBe('small');
    expect(shownImageSize('hidden')).toBe('small');
  });

  it('expands a small image to full size and reduces a full one', () => {
    expect(toggledImageSize('small')).toBe('full');
    expect(toggledImageSize('full')).toBe('small');
  });
});
