import { Injectable, computed, signal } from '@angular/core';
import type { MascotAppearance } from '@fauve/shared';
import { isPicture, readShelf, writeShelf } from './portrait-shelf';

/**
 * The pictures of the golems behind the companion. Whoever shows one asks for it, and the stage
 * draws one at a time when nothing moves on it.
 */
@Injectable({ providedIn: 'root' })
export class PortraitStudio {
  private readonly pictures = signal<ReadonlyMap<string, string>>(new Map());
  private readonly queue = signal<readonly MascotAppearance[]>([]);
  private readonly readyState = signal(false);
  /** The pictures of the last visit have been looked for. */
  readonly ready = this.readyState.asReadonly();
  private readonly refusals = signal<ReadonlySet<string>>(new Set());

  /** The golem to draw next. */
  readonly sitter = computed(() => (this.readyState() ? (this.queue()[0] ?? null) : null));

  constructor() {
    readShelf()
      .then((kept) => this.pictures.update((now) => new Map([...kept, ...now])))
      .catch(() => undefined)
      .finally(() => {
        this.queue.update((all) => all.filter((look) => this.picture(look) === null));
        this.readyState.set(true);
      });
  }

  picture(look: MascotAppearance): string | null {
    return this.pictures().get(JSON.stringify(look)) ?? null;
  }

  /** The stage could not draw it, as on a device without a graphics card. */
  refused(look: MascotAppearance): boolean {
    return this.refusals().has(JSON.stringify(look));
  }

  ask(look: MascotAppearance): void {
    const key = JSON.stringify(look);
    if (this.pictures().has(key) || this.refusals().has(key)) return;
    this.queue.update((all) =>
      all.some((one) => JSON.stringify(one) === key) ? all : [...all, look],
    );
  }

  /** Null when the stage could not draw it. Then nobody asks twice. */
  hang(look: MascotAppearance, picture: string | null): void {
    const key = JSON.stringify(look);
    this.queue.update((all) => all.filter((one) => JSON.stringify(one) !== key));
    if (!isPicture(picture)) {
      this.refusals.update((all) => new Set([...all, key]));
      return;
    }
    this.pictures.update((all) => new Map([...all, [key, picture]]));
    // Without storage, it is drawn again on the next visit.
    writeShelf(key, picture).catch(() => undefined);
  }
}
