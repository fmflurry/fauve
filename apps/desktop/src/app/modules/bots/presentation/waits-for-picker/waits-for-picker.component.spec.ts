import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { BoardCard } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { WaitsForPicker } from '@/modules/bots/presentation/waits-for-picker/waits-for-picker.component';

const at = '2026-12-01T10:00:00.000Z';

function card(id: string, patch: Partial<BoardCard> = {}): BoardCard {
  return {
    id,
    boardId: 'b',
    title: id,
    description: '',
    column: 'todo',
    priority: 'normal',
    tags: [],
    golemId: null,
    dependsOn: [],
    position: 0,
    runCount: 0,
    lastRun: null,
    archivedAt: null,
    attachments: [],
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

@Component({
  imports: [WaitsForPicker],
  template: `
    <button type="button" class="opener" (click)="open.set(true)">Choose cards…</button>
    @if (open()) {
      <fauve-waits-for-picker
        cardTitle="Ship the shop"
        [choices]="choices()"
        [selected]="selected()"
        (applied)="applied.push($event); open.set(false)"
        (cancelled)="cancels = cancels + 1; open.set(false)"
      />
    }
  `,
})
class Host {
  readonly open = signal(false);
  readonly choices = signal<readonly BoardCard[]>([
    card('a', { title: 'Write the database schema for orders', column: 'backlog' }),
    card('b', { title: 'Seed data' }),
    card('c', { title: 'Review the checkout', column: 'review' }),
  ]);
  readonly selected = signal<readonly string[]>(['b']);
  readonly applied: (readonly string[])[] = [];
  cancels = 0;
}

function opened(): { fixture: ComponentFixture<Host>; host: HTMLElement } {
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  const opener = host.querySelector<HTMLButtonElement>('.opener')!;
  opener.focus();
  opener.click();
  fixture.detectChanges();
  TestBed.tick();
  return { fixture, host };
}

const rows = (host: HTMLElement): string[] =>
  [...host.querySelectorAll('.row')].map((row) =>
    [...row.querySelectorAll('.title, .status')].map((part) => part.textContent?.trim()).join(' '),
  );

const box = (host: HTMLElement, title: string): HTMLInputElement => {
  const row = [...host.querySelectorAll<HTMLLabelElement>('.row')].find((entry) =>
    entry.textContent?.includes(title),
  );
  return row!.querySelector('input')!;
};

const button = (host: HTMLElement, label: string): HTMLButtonElement =>
  [...host.querySelectorAll<HTMLButtonElement>('.picker button')].find(
    (entry) => entry.textContent?.trim() === label,
  )!;

describe('WaitsForPicker', () => {
  it('lists each card with its column, ticks the selected ones, and starts in the search', () => {
    const { host } = opened();
    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(host.querySelector(`#${dialog.getAttribute('aria-labelledby')}`)?.textContent).toBe(
      'Waits for',
    );
    expect(rows(host)).toEqual([
      'Write the database schema for orders Backlog',
      'Seed data To do',
      'Review the checkout Review',
    ]);
    expect(host.querySelector('.row')?.getAttribute('title')).toBe(
      'Write the database schema for orders',
    );
    expect(box(host, 'Seed data').checked).toBe(true);
    expect(box(host, 'Review the checkout').checked).toBe(false);
    expect(document.activeElement).toBe(host.querySelector('input[type="search"]'));
    expect(host.querySelector('.count')?.textContent?.trim()).toBe('1 selected');
  });

  it('filters by the search and keeps ticks made before searching', () => {
    const { fixture, host } = opened();
    box(host, 'Review the checkout').click();
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'schema';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(rows(host)).toEqual(['Write the database schema for orders Backlog']);
    box(host, 'schema').click();
    search.value = 'zzz';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(host.querySelector('.empty')?.textContent).toContain('No card matches');
    button(host, 'Apply').click();
    fixture.detectChanges();
    expect(fixture.componentInstance.applied).toEqual([['a', 'b', 'c']]);
    expect(document.activeElement).toBe(host.querySelector('.opener'));
  });

  it('changes nothing on Cancel, the backdrop, or Escape, and Escape first clears the search', () => {
    const { fixture, host } = opened();
    box(host, 'Seed data').click();
    button(host, 'Cancel').click();
    fixture.detectChanges();
    expect(fixture.componentInstance.applied).toEqual([]);
    expect(fixture.componentInstance.cancels).toBe(1);

    host.querySelector<HTMLButtonElement>('.opener')!.click();
    fixture.detectChanges();
    host.querySelector<HTMLElement>('.backdrop')!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.cancels).toBe(2);

    host.querySelector<HTMLButtonElement>('.opener')!.click();
    fixture.detectChanges();
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'seed';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(search.value).toBe('');
    expect(rows(host)).toHaveLength(3);
    expect(fixture.componentInstance.cancels).toBe(2);
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.cancels).toBe(3);
    expect(fixture.componentInstance.applied).toEqual([]);
  });

  it('says when there is no other open card', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.choices.set([]);
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.empty')?.textContent?.trim()).toBe(
      'No other open card on this board.',
    );
    expect(host.querySelector('.list')).toBeNull();
  });

  it('keeps Tab and Shift+Tab inside the picker', () => {
    const { host } = opened();
    const dialog = host.querySelector('[role="dialog"]')!;
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    button(host, 'Apply').focus();
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(search);
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(button(host, 'Apply'));
  });
});
