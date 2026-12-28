import { Injectable } from '@angular/core';

export type ContextMenuItem = {
  readonly label: string;
  readonly run: () => void | Promise<void>;
};

type Offer = {
  readonly event: Event;
  readonly items: readonly ContextMenuItem[];
};

@Injectable({ providedIn: 'root' })
export class ContextMenu {
  private offered: Offer | null = null;

  offer(event: MouseEvent, items: readonly ContextMenuItem[]): void {
    this.offered = { event, items };
  }

  take(event: Event): readonly ContextMenuItem[] {
    const offered = this.offered;
    this.offered = null;
    return offered !== null && offered.event === event ? offered.items : [];
  }
}
