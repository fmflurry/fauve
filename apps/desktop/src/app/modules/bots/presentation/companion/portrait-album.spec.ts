import { mascotAppearance } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  keepPortrait,
  portraitKey,
  readPortrait,
} from '@/modules/bots/presentation/companion/portrait-album';
import { drawing } from '@/modules/bots/presentation/golem-portrait/portrait-shelf';

const look = mascotAppearance('moss', null);

describe('the picture of the companion', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(portraitKey);
  });

  it('comes back for the same look only', () => {
    expect(readPortrait(look)).toBeNull();
    keepPortrait(look, 'data:image/webp;base64,AAAA');
    expect(readPortrait(mascotAppearance('moss', null))).toBe('data:image/webp;base64,AAAA');
    expect(readPortrait({ ...look, eyes: '#123456' })).toBeNull();
  });

  it('is taken again once the figure has been redrawn', () => {
    keepPortrait(look, 'data:image/webp;base64,AAAA');
    const kept = JSON.parse(localStorage.getItem(portraitKey) ?? '{}') as Record<string, unknown>;
    localStorage.setItem(portraitKey, JSON.stringify({ ...kept, drawing: drawing - 1 }));
    expect(readPortrait(look)).toBeNull();
    // The first pictures did not say which drawing they show.
    localStorage.setItem(
      portraitKey,
      JSON.stringify({ look: kept['look'], picture: kept['picture'] }),
    );
    expect(readPortrait(look)).toBeNull();
  });

  it('never shows anything but a picture', () => {
    keepPortrait(look, 'https://example.com/spy.png');
    expect(readPortrait(look)).toBeNull();
    localStorage.setItem(portraitKey, '{');
    expect(readPortrait(look)).toBeNull();
  });

  it('does without when there is no room to keep it', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => keepPortrait(look, 'data:image/webp;base64,AAAA')).not.toThrow();
    expect(readPortrait(look)).toBeNull();
  });
});
