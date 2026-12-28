import type { HistoryHost } from '@/core/screen-history';

export class FakeHistory implements HistoryHost {
  entries: unknown[] = [{ navigationId: 1 }];
  index = 0;
  private readonly listeners: ((event: PopStateEvent) => void)[] = [];
  readonly history: HistoryHost['history'] = this.makeHistory();

  private makeHistory(): HistoryHost['history'] {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- captures History stub instance for location getter closure
    const fake = this;
    return {
      get state(): unknown {
        return fake.entries[fake.index];
      },
      pushState: (state: unknown): void => {
        this.entries = [...this.entries.slice(0, this.index + 1), state];
        this.index += 1;
      },
      replaceState: (state: unknown): void => {
        this.entries[this.index] = state;
      },
      go: (delta?: number): void => {
        const next = Math.max(0, Math.min(this.entries.length - 1, this.index + (delta ?? 0)));
        setTimeout(() => this.traverse(next));
      },
    };
  }

  depthHere(): unknown {
    return (this.entries[this.index] as Record<string, unknown> | undefined)?.['fauveScreen'];
  }

  addEventListener(_type: 'popstate', listener: (event: PopStateEvent) => void): void {
    this.listeners.push(listener);
  }

  navigate(): void {
    this.history.pushState({ navigationId: this.entries.length + 1 }, '');
  }

  async back(): Promise<void> {
    this.traverse(this.index - 1);
    await settle();
  }

  private traverse(index: number): void {
    this.index = index;
    const event = { state: this.entries[index] } as PopStateEvent;
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

export async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await new Promise((resolve) => setTimeout(resolve));
  }
}
