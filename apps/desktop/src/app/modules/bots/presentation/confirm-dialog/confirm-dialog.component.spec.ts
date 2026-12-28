import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';

@Component({
  imports: [ConfirmDialog],
  template: `
    <button type="button" class="opener" (click)="open.set(true)">Delete</button>
    @if (open()) {
      <fauve-confirm-dialog
        heading="Delete skill greet?"
        body="This cannot be undone."
        confirmLabel="Delete skill"
        (confirmed)="events.push('confirmed'); open.set(false)"
        (cancelled)="events.push('cancelled'); open.set(false)"
      />
    }
  `,
})
class Host {
  readonly open = signal(false);
  readonly events: string[] = [];
}

describe('ConfirmDialog', () => {
  function opened(): { host: HTMLElement; events: string[]; refresh: () => void } {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const opener = host.querySelector<HTMLButtonElement>('.opener')!;
    opener.focus();
    opener.click();
    fixture.detectChanges();
    TestBed.tick();
    return {
      host,
      events: fixture.componentInstance.events,
      refresh: () => fixture.detectChanges(),
    };
  }

  const button = (host: HTMLElement, label: string): HTMLButtonElement =>
    [...host.querySelectorAll<HTMLButtonElement>('.dialog button')].find(
      (b) => b.textContent?.trim() === label,
    )!;

  it('starts on Cancel and keeps Tab and Shift+Tab inside', () => {
    const { host } = opened();
    const dialog = host.querySelector('[role="alertdialog"]')!;
    expect(document.activeElement).toBe(button(host, 'Cancel'));
    button(host, 'Delete skill').focus();
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(button(host, 'Cancel'));
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(button(host, 'Delete skill'));
  });

  it('names itself with ids of its own', () => {
    const { host } = opened();
    const dialog = host.querySelector('[role="alertdialog"]')!;
    const title = dialog.getAttribute('aria-labelledby')!;
    expect(host.querySelector(`#${title}`)?.textContent).toBe('Delete skill greet?');
    expect(title).not.toBe('confirm-title');
  });

  it('cancels from the backdrop and gives focus back to the opener', () => {
    const { host, events, refresh } = opened();
    host.querySelector<HTMLElement>('.backdrop')!.click();
    refresh();
    expect(events).toEqual(['cancelled']);
    expect(document.activeElement).toBe(host.querySelector('.opener'));
  });

  it('confirms from its confirm button, and never from Cancel or Escape', () => {
    const first = opened();
    button(first.host, 'Cancel').click();
    const second = opened();
    second.host
      .querySelector('[role="alertdialog"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect([...first.events, ...second.events]).toEqual(['cancelled', 'cancelled']);
    const { host, events } = opened();
    button(host, 'Delete skill').click();
    expect(events).toEqual(['confirmed']);
  });
});
