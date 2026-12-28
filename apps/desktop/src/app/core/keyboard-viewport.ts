import { DestroyRef, Injectable, inject } from '@angular/core';
import { viewportRepair } from '@/core/rules/keyboard-viewport.rule';

export const keyboardSettleMs = 350;

const keyboardFields =
  'textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
  'input:not([type="button"], [type="checkbox"], [type="color"], [type="file"], ' +
  '[type="hidden"], [type="image"], [type="radio"], [type="range"], [type="reset"], [type="submit"])';

function holdsKeyboard(element: Element | null): boolean {
  return element instanceof HTMLElement && element.matches(keyboardFields);
}

function installedOnTouch(): boolean {
  if (typeof window.matchMedia !== 'function' || !window.matchMedia('(pointer: coarse)').matches) {
    return false;
  }
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone || window.matchMedia('(display-mode: standalone)').matches;
}

function cssAnimations(): CSSAnimation[] {
  if (typeof document.getAnimations !== 'function' || typeof CSSAnimation === 'undefined') {
    return [];
  }
  return document.getAnimations().filter((animation) => animation instanceof CSSAnimation);
}

function animationTarget(animation: CSSAnimation): Element | null {
  return (animation.effect as KeyframeEffect | null)?.target ?? null;
}

function animationKey(animation: CSSAnimation): string {
  return `${(animation.effect as KeyframeEffect | null)?.pseudoElement ?? ''}|${animation.animationName}`;
}

@Injectable({ providedIn: 'root' })
export class KeyboardViewport {
  private tallest = 0;
  private width = 0;
  private settle: ReturnType<typeof setTimeout> | undefined;
  private remeasuredAt: number | null = null;

  constructor() {
    if (!installedOnTouch()) {
      return;
    }
    this.measure();
    const stop = new AbortController();
    const options = { signal: stop.signal };
    window.addEventListener('resize', () => this.measure(), options);
    document.addEventListener('focusout', () => this.repairAfterKeyboard(), options);
    document.addEventListener(
      'focusin',
      (event) => {
        if (holdsKeyboard(event.target as Element | null)) {
          this.remeasuredAt = null;
        }
      },
      options,
    );
    window.visualViewport?.addEventListener('resize', () => this.repairAfterKeyboard(), options);
    inject(DestroyRef).onDestroy(() => {
      stop.abort();
      clearTimeout(this.settle);
    });
  }

  private measure(): void {
    if (window.innerWidth !== this.width) {
      this.width = window.innerWidth;
      this.tallest = window.innerHeight;
      return;
    }
    this.tallest = Math.max(this.tallest, window.innerHeight);
  }

  private repairAfterKeyboard(): void {
    clearTimeout(this.settle);
    this.settle = setTimeout(() => this.repair(), keyboardSettleMs);
  }

  private repair(): void {
    if (holdsKeyboard(document.activeElement)) {
      return;
    }
    this.measure();
    const viewport = window.visualViewport;
    const plan = viewportRepair({
      height: window.innerHeight,
      tallest: this.tallest,
      pageHeight: document.documentElement.scrollHeight,
      offsetTop: viewport?.offsetTop ?? 0,
      scale: viewport?.scale ?? 1,
      scrollY: window.scrollY,
    });
    if (plan.remeasure && this.remeasuredAt !== window.innerHeight) {
      this.remeasuredAt = window.innerHeight;
      this.remeasure();
    }
    if (plan.scroll) {
      window.scrollTo(0, 0);
    }
  }

  private remeasure(): void {
    const body = document.body;
    const { scrollX, scrollY } = window;
    const focused = document.activeElement;
    const scrolled = Array.from(body.querySelectorAll<HTMLElement>('*'))
      .filter((element) => element.scrollTop !== 0 || element.scrollLeft !== 0)
      .map((element) => ({ element, top: element.scrollTop, left: element.scrollLeft }));
    const running = new Map<Element, Map<string, CSSNumberish>>();
    for (const animation of cssAnimations()) {
      const target = animationTarget(animation);
      if (target !== null && animation.currentTime !== null) {
        const times = running.get(target) ?? new Map<string, CSSNumberish>();
        times.set(animationKey(animation), animation.currentTime);
        running.set(target, times);
      }
    }
    const display = body.style.display;
    body.style.display = 'none';
    void body.offsetHeight;
    body.style.display = display;
    for (const { element, top, left } of scrolled) {
      element.scrollTop = top;
      element.scrollLeft = left;
    }
    window.scrollTo(scrollX, scrollY);
    for (const animation of cssAnimations()) {
      const target = animationTarget(animation);
      const time = target === null ? undefined : running.get(target)?.get(animationKey(animation));
      if (time !== undefined) {
        animation.currentTime = time;
      } else if (animation.effect?.getComputedTiming().endTime !== Infinity) {
        animation.finish();
      }
    }
    if (focused instanceof HTMLElement && focused !== body && document.activeElement !== focused) {
      focused.focus({ preventScroll: true });
    }
  }
}
