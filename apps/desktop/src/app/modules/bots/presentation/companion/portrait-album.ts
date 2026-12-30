import { signal } from '@angular/core';
import type { MascotAppearance } from '@fauve/shared';
import { drawing } from '@/modules/bots/presentation/golem-portrait/portrait-shelf';

// The dock can be mounted before the stage takes its first picture.
const revision = signal(0);

export const portraitKey = 'fauve.companionPortrait';

/** The picture that the stage took of this very look, if it did. */
export function readPortrait(look: MascotAppearance): string | null {
  revision();
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(portraitKey) ?? 'null');
    if (typeof kept !== 'object' || kept === null) return null;
    const { drawing: shown, look: of, picture } = kept as Record<string, unknown>;
    return shown === drawing &&
      of === JSON.stringify(look) &&
      typeof picture === 'string' &&
      picture.startsWith('data:image/')
      ? picture
      : null;
  } catch {
    return null;
  }
}

export function keepPortrait(look: MascotAppearance, picture: string): void {
  try {
    localStorage.setItem(
      portraitKey,
      JSON.stringify({ drawing, look: JSON.stringify(look), picture }),
    );
    revision.update((value) => value + 1);
  } catch {
    // The flat drawing stays.
  }
}
