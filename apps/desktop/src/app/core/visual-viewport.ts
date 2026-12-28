import { DestroyRef, Injectable, inject } from '@angular/core';
import { visualFrame } from '@/core/rules/keyboard-viewport.rule';

export const visualTopProperty = '--visual-top';
export const visualHeightProperty = '--visual-height';
export const keyboardInsetProperty = '--keyboard-inset';

@Injectable({ providedIn: 'root' })
export class VisualFrameWatch {
  private frame = 0;

  constructor() {
    const viewport = window.visualViewport;
    if (
      viewport === null ||
      viewport === undefined ||
      typeof window.matchMedia !== 'function' ||
      !window.matchMedia('(pointer: coarse)').matches
    ) {
      return;
    }
    const stop = new AbortController();
    const options = { signal: stop.signal };
    const schedule = (): void => {
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => this.publish(viewport));
    };
    viewport.addEventListener('resize', schedule, options);
    viewport.addEventListener('scroll', schedule, options);
    window.addEventListener('resize', schedule, options);
    this.publish(viewport);
    inject(DestroyRef).onDestroy(() => {
      stop.abort();
      cancelAnimationFrame(this.frame);
    });
  }

  private publish(viewport: VisualViewport): void {
    const root = document.documentElement;
    const frame = visualFrame({
      layoutHeight: root.clientHeight,
      offsetTop: viewport.offsetTop,
      height: viewport.height,
      scale: viewport.scale,
    });
    if (frame === null) {
      root.style.removeProperty(visualTopProperty);
      root.style.removeProperty(visualHeightProperty);
      root.style.removeProperty(keyboardInsetProperty);
      return;
    }
    root.style.setProperty(visualTopProperty, `${frame.top}px`);
    root.style.setProperty(visualHeightProperty, `${frame.height}px`);
    root.style.setProperty(keyboardInsetProperty, `${frame.keyboard}px`);
  }
}
