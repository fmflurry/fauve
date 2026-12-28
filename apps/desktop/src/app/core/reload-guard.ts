import { Injectable, computed, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class ReloadGuard {
  private readonly holds = signal<ReadonlySet<string>>(new Set());

  readonly busy = computed(() => this.holds().size > 0);

  hold(reason: string, held: boolean): void {
    this.holds.update((current) => {
      if (current.has(reason) === held) {
        return current;
      }
      const next = new Set(current);
      if (held) {
        next.add(reason);
      } else {
        next.delete(reason);
      }
      return next;
    });
  }
}
