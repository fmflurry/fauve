import { DOCUMENT, DestroyRef, Injectable, inject, signal } from '@angular/core';

/** Track requests started by a user interaction, leaving polling and idle refreshes quiet. */
@Injectable({ providedIn: 'root' })
export class ActionFeedback {
  private readonly count = signal(0);
  readonly pending = this.count.asReadonly();
  private interaction = false;

  constructor() {
    const document = inject(DOCUMENT);
    const stop = new AbortController();
    let reset: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      // Include synchronous handlers and their microtasks, even if they stop propagation.
      this.interaction = true;
      clearTimeout(reset);
      reset = setTimeout(() => (this.interaction = false), 0);
    };
    for (const event of ['click', 'submit', 'change', 'input', 'keydown', 'drop', 'pointerup']) {
      document.addEventListener(event, start, {
        capture: true,
        passive: true,
        signal: stop.signal,
      });
    }
    inject(DestroyRef).onDestroy(() => {
      stop.abort();
      clearTimeout(reset);
    });
  }

  request<T>(work: Promise<T>): Promise<T> {
    if (!this.interaction) return work;
    this.count.update((count) => count + 1);
    return work.finally(() => this.count.update((count) => count - 1));
  }
}
