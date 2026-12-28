import { DestroyRef, InjectionToken, Injectable, inject } from '@angular/core';

export interface HistoryHost {
  readonly history: Pick<History, 'state' | 'pushState' | 'replaceState' | 'go'>;
  addEventListener(
    type: 'popstate',
    listener: (event: PopStateEvent) => void,
    options: { signal: AbortSignal },
  ): void;
}

export const historyHost = new InjectionToken<HistoryHost>('HistoryHost', {
  providedIn: 'root',
  factory: () => window,
});

export const screenDepthKey = 'fauveScreen';

export interface ScreenEntry {
  close(): void;
}

interface Layer {
  readonly onBack: () => void;
  pushed: boolean;
}

function depthOf(state: unknown): number | null {
  if (typeof state !== 'object' || state === null) {
    return null;
  }
  const depth = (state as Record<string, unknown>)[screenDepthKey];
  return typeof depth === 'number' && Number.isInteger(depth) && depth >= 0 ? depth : null;
}

@Injectable({ providedIn: 'root' })
export class ScreenHistory {
  private readonly host = inject(historyHost);
  private readonly layers: Layer[] = [];
  private backBy = 0;
  private backScheduled = false;
  private pendingPops = 0;
  private settling = false;
  private readonly afterBack: (() => void)[] = [];

  navigateAfterClose(navigate: () => void): void {
    if (this.waiting() || this.settling) {
      this.afterBack.push(navigate);
    } else {
      navigate();
    }
  }

  constructor() {
    if (depthOf(this.host.history.state) === null) {
      this.stamp(0);
    }
    const destroyed = new AbortController();
    inject(DestroyRef).onDestroy(() => destroyed.abort());
    this.host.addEventListener('popstate', (event) => this.onPop(event.state), {
      signal: destroyed.signal,
    });
  }

  get depth(): number {
    return this.layers.length;
  }

  open(onBack: () => void): ScreenEntry {
    const layer: Layer = { onBack, pushed: false };
    this.layers.push(layer);
    if (!this.waiting()) {
      this.push(layer);
    }
    return { close: () => this.close(layer) };
  }

  private waiting(): boolean {
    return this.pendingPops > 0 || this.backScheduled;
  }

  private push(layer: Layer): void {
    const depth = this.layers.indexOf(layer) + 1;
    // The entry can come from the router, or carry the depth it had before a reload: the router
    // writes the state it read at start back once its first page is ready.
    if (depthOf(this.host.history.state) !== depth - 1) {
      this.stamp(depth - 1);
    }
    this.host.history.pushState(this.withDepth(depth), '');
    layer.pushed = true;
  }

  private stamp(depth: number): void {
    this.host.history.replaceState(this.withDepth(depth), '');
  }

  private withDepth(depth: number): Record<string, unknown> {
    const state: unknown = this.host.history.state;
    const kept = typeof state === 'object' && state !== null ? state : {};
    return { ...kept, [screenDepthKey]: depth };
  }

  private close(layer: Layer): void {
    const index = this.layers.indexOf(layer);
    if (index === -1) {
      return;
    }
    const removed = this.layers.splice(index);
    const pushed = removed.filter((entry) => entry.pushed).length;
    const here = depthOf(this.host.history.state);
    if (pushed > 0 && here !== null && here > index) {
      this.back(Math.min(pushed, here - index));
    }
  }

  private back(steps: number): void {
    this.backBy += steps;
    if (this.backScheduled) {
      return;
    }
    this.backScheduled = true;
    queueMicrotask(() => {
      this.backScheduled = false;
      const steps = this.backBy;
      this.backBy = 0;
      if (steps > 0) {
        this.pendingPops += 1;
        this.host.history.go(-steps);
      } else {
        this.flush();
      }
    });
  }

  private onPop(state: unknown): void {
    if (this.pendingPops > 0) {
      this.pendingPops -= 1;
      if (this.pendingPops === 0) {
        this.flush();
        // Angular schedules its popstate navigation on the next task. Let it
        // process the dialog's old URL before leaving for a different route.
        this.settling = true;
        setTimeout(() => {
          this.settling = false;
          if (!this.waiting()) {
            for (const navigate of this.afterBack.splice(0)) navigate();
          }
        });
      }
      return;
    }
    const depth = depthOf(state);
    if (depth === null) {
      return;
    }
    if (depth > this.layers.length) {
      this.back(depth - this.layers.length);
      return;
    }
    while (this.layers.length > depth) {
      this.layers.pop()?.onBack();
    }
  }

  private flush(): void {
    for (const layer of this.layers) {
      if (!layer.pushed && !this.waiting()) {
        this.push(layer);
      }
    }
  }
}

export function closeOnBack(onBack: () => boolean | void): void {
  const screens = inject(ScreenHistory);
  let entry: ScreenEntry;
  const open = (): void => {
    entry = screens.open(() => {
      if (onBack() === false) {
        open();
      }
    });
  };
  open();
  inject(DestroyRef).onDestroy(() => entry.close());
}
