import { Directive, ElementRef, effect, inject, input } from '@angular/core';
import { Preferences } from '@/core/preferences';

@Directive({ selector: 'fauve-bot-avatar[fauveGaze]' })
export class GolemGaze {
  readonly surface = input.required<HTMLElement | null>({ alias: 'fauveGaze' });
  private readonly avatar = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly preferences = inject(Preferences);

  constructor() {
    effect((cleanup) => {
      const surface = this.surface();
      if (!surface || this.preferences.discreetGolems()) return;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      const listeners = new AbortController();
      const options = { signal: listeners.signal, passive: true };
      const avatar = this.avatar;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const endWink = () => avatar.classList.remove('wink');
      const reset = () => {
        clearTimeout(timer);
        endWink();
        avatar.style.removeProperty('--look-x');
        avatar.style.removeProperty('--look-y');
      };
      const look = (event: PointerEvent) => {
        if (reduced?.matches || !event.isPrimary) return;
        const { left, top, width, height } = avatar.getBoundingClientRect();
        if (!width || !height) return;
        avatar.style.setProperty('--look-x', String(direction(event.clientX - left, width)));
        avatar.style.setProperty('--look-y', String(direction(event.clientY - top, height)));
      };
      surface.addEventListener(
        'pointermove',
        (event) => {
          if (event.pointerType !== 'touch') look(event);
        },
        options,
      );
      surface.addEventListener(
        'pointerdown',
        (event) => {
          if (event.button !== 0 || reduced?.matches || !event.isPrimary) return;
          look(event);
          avatar.classList.add('wink');
          clearTimeout(timer);
          timer = setTimeout(event.pointerType === 'touch' ? reset : endWink, 850);
        },
        options,
      );
      surface.addEventListener(
        'pointerleave',
        (event) => {
          if (event.pointerType !== 'touch') reset();
        },
        options,
      );
      surface.addEventListener('pointercancel', reset, options);
      reduced?.addEventListener('change', reset, options);
      avatar.classList.add('curious');
      cleanup(() => {
        listeners.abort();
        reset();
        avatar.classList.remove('curious');
      });
    });
  }
}

function direction(offset: number, size: number): number {
  return Math.max(-1, Math.min(1, (offset / size - 0.5) * 2));
}
