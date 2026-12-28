import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { BoardCard, Bot } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { ArchivedCardDialog } from '@/modules/bots/presentation/archived-card-dialog/archived-card-dialog.component';

const at = '2026-11-25T10:00:00.000Z';
const later = '2026-11-26T15:30:00.000Z';
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

function card(patch: Partial<BoardCard> = {}): BoardCard {
  return {
    id: 'old',
    boardId: 'shop',
    title: 'Old checkout',
    description: 'Move the checkout to Stripe.\nKeep the old flow behind a flag.',
    column: 'done',
    priority: 'urgent',
    tags: [],
    golemId: builder,
    dependsOn: [],
    position: 0,
    runCount: 2,
    lastRun: {
      startedAt: at,
      finishedAt: later,
      result: 'Checkout **moved**, see `checkout.ts`',
      error: null,
      assistantMessageId: null,
      waitingFor: null,
    },
    archivedAt: later,
    attachments: [],
    createdAt: at,
    updatedAt: later,
    ...patch,
  };
}

function render(shown: BoardCard): {
  fixture: ComponentFixture<ArchivedCardDialog>;
  closes: () => number;
} {
  TestBed.configureTestingModule({ imports: [ArchivedCardDialog] });
  const fixture = TestBed.createComponent(ArchivedCardDialog);
  fixture.componentRef.setInput('card', shown);
  fixture.componentRef.setInput('golems', [{ id: builder, name: 'Builder' } as Bot]);
  let closed = 0;
  fixture.componentInstance.closed.subscribe(() => (closed += 1));
  fixture.detectChanges();
  return { fixture, closes: () => closed };
}

function root(fixture: ComponentFixture<ArchivedCardDialog>): HTMLElement {
  return fixture.nativeElement as HTMLElement;
}

function fact(fixture: ComponentFixture<ArchivedCardDialog>, label: string): string | undefined {
  const row = [...root(fixture).querySelectorAll('.facts > div')].find(
    (entry) => entry.querySelector('dt')?.textContent?.trim() === label,
  );
  return row?.querySelector('dd')?.textContent?.trim();
}

function words(fixture: ComponentFixture<ArchivedCardDialog>): string {
  return root(fixture).textContent?.replace(/\s+/g, ' ') ?? '';
}

describe('ArchivedCardDialog', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the card as the card dialog does: title, tags, task, priority, golem, report, dates', () => {
    const { fixture } = render(card({ tags: ['bug', 'Stripe'] }));
    const dialog = root(fixture).querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(
      [...root(fixture).querySelectorAll('fauve-tag-sigil')].map((tag) => tag.textContent?.trim()),
    ).toEqual(['bug', 'Stripe']);
    const titleId = dialog?.getAttribute('aria-labelledby') ?? '';
    expect(root(fixture).querySelector(`#${titleId}`)?.textContent?.trim()).toBe('Old checkout');
    expect(root(fixture).querySelector('.archived-tag')?.textContent).toBe('Archived');
    expect(root(fixture).querySelector('.status.done')?.textContent?.trim()).toBe('Done');
    expect(root(fixture).querySelector('.priority.urgent')?.textContent).toBe('urgent');
    expect(words(fixture)).toContain('Run 2 times');
    expect(root(fixture).querySelector('.task')?.textContent).toBe(
      'Move the checkout to Stripe.\nKeep the old flow behind a flag.',
    );
    expect(root(fixture).querySelector('.report strong')?.textContent).toBe('moved');
    expect(fact(fixture, 'Agent')).toBe('Builder');
    expect(fact(fixture, 'Priority')).toBe('urgent');
    const labels = [...root(fixture).querySelectorAll('.facts dt')].map((entry) =>
      entry.textContent?.trim(),
    );
    expect(labels).toEqual([
      'Agent',
      'Priority',
      'Created',
      'Last edited',
      'Last run started',
      'Last run finished',
      'Archived',
    ]);
    expect(fact(fixture, 'Archived')).toBe(new Date(later).toLocaleString());
  });

  it('offers nothing to edit, run, move, or delete', () => {
    const { fixture } = render(card());
    expect(
      root(fixture).querySelectorAll('input, textarea, select, form, [role="combobox"]').length,
    ).toBe(0);
    const buttons = [...root(fixture).querySelectorAll('button')].map(
      (entry) => entry.getAttribute('aria-label') ?? entry.textContent?.trim(),
    );
    expect(buttons).toEqual(['Close card', 'Close']);
    expect(words(fixture)).toContain('Read only. Restore the card to change it.');
  });

  it('says when a card has no task, no report, or no golem, and shows a run error', () => {
    const { fixture } = render(
      card({
        description: '  ',
        golemId: null,
        lastRun: {
          startedAt: at,
          finishedAt: null,
          result: null,
          error: 'The agent stopped',
          assistantMessageId: null,
          waitingFor: null,
        },
      }),
    );
    expect(words(fixture)).toContain('No task written.');
    expect(words(fixture)).toContain('No report from an agent.');
    expect(fact(fixture, 'Agent')).toBe('No agent');
    expect(root(fixture).querySelector('.problem')?.textContent).toBe('The agent stopped');
    const labels = [...root(fixture).querySelectorAll('.facts dt')].map((entry) =>
      entry.textContent?.trim(),
    );
    expect(labels).not.toContain('Last run finished');
  });

  it('names a golem that is gone as deleted', () => {
    const { fixture } = render(card({ golemId: '00000000-0000-4000-8000-000000000000' }));
    expect(fact(fixture, 'Agent')).toBe('Deleted agent');
  });

  it('closes on its close button, its Close button, Escape, and a backdrop click', () => {
    const { fixture, closes } = render(card());
    root(fixture).querySelector<HTMLButtonElement>('[aria-label="Close card"]')?.click();
    expect(closes()).toBe(1);
    root(fixture).querySelector<HTMLButtonElement>('footer .primary')?.click();
    expect(closes()).toBe(2);
    root(fixture)
      .querySelector('[role="dialog"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(closes()).toBe(3);
    root(fixture).querySelector<HTMLElement>('.backdrop')?.click();
    expect(closes()).toBe(4);
  });

  it('gives the focus back to what opened it', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { fixture } = render(card());
    root(fixture).querySelector<HTMLButtonElement>('footer .primary')?.click();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('keeps Tab inside the card', () => {
    const { fixture } = render(card());
    const dialog = root(fixture).querySelector<HTMLElement>('[role="dialog"]');
    const close = root(fixture).querySelector<HTMLButtonElement>('footer .primary');
    const first = root(fixture).querySelector<HTMLButtonElement>('[aria-label="Close card"]');
    close?.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    dialog?.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    const back = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    dialog?.dispatchEvent(back);
    expect(document.activeElement).toBe(close);
  });
});
