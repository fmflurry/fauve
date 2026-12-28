import { Injectable, signal } from '@angular/core';
import {
  readHiddenGolems,
  toggleHidden,
  writeHiddenGolems,
} from '@/modules/bots/core/rules/activity-view';

export const activityHiddenKey = 'fauve.activity.hiddenGolems';

@Injectable({ providedIn: 'root' })
export class ActivityFilterState {
  readonly hidden = signal<ReadonlySet<string>>(readStored());

  toggle(key: string): void {
    this.set(toggleHidden(this.hidden(), key));
  }

  showAll(): void {
    this.set(new Set());
  }

  private set(next: ReadonlySet<string>): void {
    this.hidden.set(next);
    try {
      localStorage.setItem(activityHiddenKey, writeHiddenGolems(next));
    } catch {
      // Kept for this session only, as in a private window.
    }
  }
}

function readStored(): ReadonlySet<string> {
  try {
    return readHiddenGolems(localStorage.getItem(activityHiddenKey));
  } catch {
    return new Set();
  }
}
