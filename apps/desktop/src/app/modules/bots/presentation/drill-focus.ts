import { afterNextRender, type ElementRef, type Injector } from '@angular/core';

export function focusRow(host: ElementRef<HTMLElement>, injector: Injector, kind: string): void {
  afterNextRender(
    () => host.nativeElement.querySelector<HTMLElement>(`[data-kind="${kind}"]`)?.focus(),
    { injector },
  );
}
