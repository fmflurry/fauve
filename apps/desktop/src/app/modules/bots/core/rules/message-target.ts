import { Injectable, signal } from '@angular/core';

export type WantedMessage = {
  readonly kind: 'chat' | 'channel';
  readonly placeId: string;
  readonly id: string;
};

@Injectable({ providedIn: 'root' })
export class MessageTarget {
  private readonly state = signal<WantedMessage | null>(null);
  readonly wanted = this.state.asReadonly();

  want(target: WantedMessage | null): void {
    this.state.set(target);
  }
}

export function showMessage(list: HTMLElement, id: string): boolean {
  const row = list.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
  if (row === null) {
    return false;
  }
  const above = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
  list.scrollTop += above - list.clientHeight / 4;
  row.tabIndex = -1;
  row.focus({ preventScroll: true });
  row.animate?.(
    [
      { outline: '2px solid var(--accent)', outlineOffset: '4px' },
      { outline: '2px solid transparent', outlineOffset: '4px' },
    ],
    { duration: 2_500, easing: 'ease-in' },
  );
  return true;
}
