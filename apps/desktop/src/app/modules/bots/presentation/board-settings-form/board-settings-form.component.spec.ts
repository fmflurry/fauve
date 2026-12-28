import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Board, Bot, UpdateBoardRequest } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { BoardSettingsForm } from '@/modules/bots/presentation/board-settings-form/board-settings-form.component';

const at = '2026-11-25T10:00:00.000Z';

const shop: Board = {
  id: 'shop',
  name: 'Shop',
  description: '',
  context: 'Repo at ~/shop',
  autoRun: false,
  defaultGolemId: null,
  scope: 'personal',
  color: null,
  manualGolemIds: [],
  golemIds: [],
  channelId: null,
  createdAt: at,
  updatedAt: at,
  counts: { backlog: 0, todo: 0, running: 0, review: 0, done: 0, failed: 0 },
  blockedCount: 0,
  cards: [],
};

const golems = [
  { id: 'builder', name: 'Builder' },
  { id: 'tester', name: 'Tester' },
] as unknown as Bot[];

function render(board: Board = shop): ComponentFixture<BoardSettingsForm> {
  TestBed.configureTestingModule({ imports: [BoardSettingsForm] });
  const fixture = TestBed.createComponent(BoardSettingsForm);
  fixture.componentRef.setInput('board', board);
  fixture.componentRef.setInput('golems', golems);
  fixture.detectChanges();
  return fixture;
}

function golemField(fixture: ComponentFixture<BoardSettingsForm>): HTMLInputElement {
  const found = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
    'input[role="combobox"][aria-label="Default agent"]',
  );
  if (found === null) {
    throw new Error('no default agent field');
  }
  return found;
}

function pickGolem(fixture: ComponentFixture<BoardSettingsForm>, label: string): void {
  golemField(fixture).focus();
  golemField(fixture).click();
  fixture.detectChanges();
  const option = [
    ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('[role="option"]'),
  ].find((entry) => entry.textContent?.trim() === label);
  if (option === undefined) {
    throw new Error(`No option ${label}`);
  }
  option.click();
  fixture.detectChanges();
}

function field(fixture: ComponentFixture<BoardSettingsForm>): HTMLTextAreaElement {
  const area = (fixture.nativeElement as HTMLElement).querySelector('textarea');
  if (area === null) {
    throw new Error('no context field');
  }
  return area;
}

function button(fixture: ComponentFixture<BoardSettingsForm>, label: string): HTMLButtonElement {
  const found = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (found === undefined) {
    throw new Error(`No button ${label}`);
  }
  return found;
}

describe('BoardSettingsForm', () => {
  it('keeps an open Coder wizard across card refreshes and leaves remote choices alone', () => {
    const fixture = render();
    const saved: UpdateBoardRequest[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
    button(fixture, 'Configure Coder defaults').click();
    fixture.detectChanges();
    fixture.componentRef.setInput('board', { ...shop, updatedAt: '2026-11-25T10:01:00.000Z' });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('dialog')).not.toBeNull();
    button(fixture, 'Cancel').click();
    field(fixture).value = 'Edit';
    field(fixture).dispatchEvent(new Event('input'));
    fixture.componentRef.setInput('board', {
      ...shop,
      coderDefaults: { target: 'new', binding: 'a'.repeat(64) },
    });
    fixture.detectChanges();
    button(fixture, 'Save').click();
    expect(saved.at(-1)).not.toHaveProperty('coderDefaults');
  });
  it('requires merges by default and saves the opt-out', () => {
    const fixture = render();
    const saved: UpdateBoardRequest[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
    const checkbox = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      '.merge input',
    )!;
    expect(checkbox.checked).toBe(true);
    checkbox.click();
    button(fixture, 'Save').click();
    expect(saved.at(-1)?.requirePrMerge).toBe(false);
  });

  it.each([
    ['.merge', 'stay in Review until every merge is confirmed'],
    ['.auto-run', 'starts the next ones that are ready'],
  ])('ties the explanation to the %s checkbox', (label, text) => {
    const root = render().nativeElement as HTMLElement;
    const id = root.querySelector(label + ' input')!.getAttribute('aria-describedby');
    expect(id && root.querySelector('#' + id)?.textContent).toContain(text);
  });

  it('says when the board ships every card', () => {
    const coderDefaults = { target: 'mini', binding: 'a'.repeat(64) };
    const fixture = render({ ...shop, coderDefaults });
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).not.toContain('Ships every card');
    fixture.componentRef.setInput('board', {
      ...shop,
      coderDefaults: { ...coderDefaults, ship: true },
    });
    fixture.detectChanges();
    expect(root.textContent).toContain('Ships every card');
  });

  it('saves auto-run when the owner changes it here, and never undoes the toolbar switch', () => {
    const fixture = render();
    const saved: UpdateBoardRequest[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
    const checkbox = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      '.auto-run input',
    )!;
    field(fixture).value = 'Repo at ~/shop, use pnpm';
    field(fixture).dispatchEvent(new Event('input'));
    fixture.componentRef.setInput('board', { ...shop, autoRun: true });
    fixture.detectChanges();
    expect(checkbox.checked).toBe(true);
    checkbox.click();
    fixture.detectChanges();
    checkbox.click();
    button(fixture, 'Save').click();
    expect(saved.at(-1)).not.toHaveProperty('autoRun');
    checkbox.click();
    button(fixture, 'Save').click();
    expect(saved.at(-1)?.autoRun).toBe(false);
  });

  it('keeps the context being typed while a running card refreshes the board, then saves it', () => {
    const fixture = render();
    const saved: UpdateBoardRequest[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
    field(fixture).value = 'Repo at ~/shop, use pnpm';
    field(fixture).dispatchEvent(new Event('input'));

    fixture.componentRef.setInput('board', { ...shop, updatedAt: '2026-11-25T10:01:00.000Z' });
    fixture.detectChanges();
    expect(field(fixture).value).toBe('Repo at ~/shop, use pnpm');

    button(fixture, 'Save').click();
    expect(saved).toEqual([{ name: 'Shop', description: '', context: 'Repo at ~/shop, use pnpm' }]);
  });

  it('shows a refreshed board when nothing was typed', () => {
    const fixture = render();
    fixture.componentRef.setInput('board', { ...shop, context: 'Repo at ~/new-shop' });
    fixture.detectChanges();
    expect(field(fixture).value).toBe('Repo at ~/new-shop');
  });

  it('shows the default golem and saves the one picked', () => {
    const fixture = render({ ...shop, defaultGolemId: 'builder' });
    const saved: UpdateBoardRequest[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
    expect(golemField(fixture).value).toBe('Builder');

    pickGolem(fixture, 'Tester');
    fixture.componentRef.setInput('board', { ...shop, defaultGolemId: 'builder', updatedAt: at });
    fixture.detectChanges();
    expect(golemField(fixture).value).toBe('Tester');
    button(fixture, 'Save').click();
    expect(saved.at(-1)?.defaultGolemId).toBe('tester');
  });

  it('leaves an unchanged default golem out of the save', () => {
    const fixture = render({ ...shop, defaultGolemId: 'builder' });
    const saved: UpdateBoardRequest[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
    field(fixture).value = 'Repo at ~/shop';
    field(fixture).dispatchEvent(new Event('input'));
    button(fixture, 'Save').click();
    expect(saved).toEqual([{ name: 'Shop', description: '', context: 'Repo at ~/shop' }]);
    expect('defaultGolemId' in (saved[0] ?? {})).toBe(false);
  });

  it('clears the default golem', () => {
    const fixture = render({ ...shop, defaultGolemId: 'builder' });
    const saved: UpdateBoardRequest[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
    pickGolem(fixture, 'No default agent');
    button(fixture, 'Save').click();
    expect(saved.at(-1)?.defaultGolemId).toBeNull();
  });

  it('deletes the board only once the owner confirms', () => {
    const fixture = render();
    let deleted = 0;
    fixture.componentInstance.deleted.subscribe(() => (deleted += 1));
    button(fixture, 'Delete board…').click();
    fixture.detectChanges();
    expect(deleted).toBe(0);
    button(fixture, 'Delete board').click();
    expect(deleted).toBe(1);
  });
});

describe('BoardSettingsForm as a project (ADR 0201)', () => {
  it('saves the scope, the color, and the golems added by hand, only when they changed', () => {
    const fixture = render({
      ...shop,
      cards: [
        {
          id: 'c1',
          boardId: 'shop',
          title: 'Pay',
          description: '',
          column: 'todo',
          priority: 'normal',
          tags: [],
          golemId: 'builder',
          dependsOn: [],
          position: 0,
          runCount: 0,
          lastRun: null,
          archivedAt: null,
          attachments: [],
          createdAt: at,
          updatedAt: at,
        },
      ],
    });
    const emitted: UpdateBoardRequest[] = [];
    fixture.componentInstance.saved.subscribe((patch) => emitted.push(patch));
    const root = fixture.nativeElement as HTMLElement;
    const boxes = [...root.querySelectorAll<HTMLInputElement>('.golem-list input')];
    expect(boxes[0]?.checked).toBe(true);
    expect(boxes[0]?.disabled).toBe(true);
    boxes[1]?.click();
    root.querySelector<HTMLInputElement>('input[name="scope"][value="work"]')?.click();
    root.querySelector<HTMLButtonElement>('.swatch[aria-label="Color #3fa37a"]')?.click();
    fixture.detectChanges();
    button(fixture, 'Save').click();
    expect(emitted.at(-1)).toMatchObject({
      scope: 'work',
      color: '#3fa37a',
      golemIds: ['tester'],
    });
  });

  it('leaves the scope, the color, and the golems out of a save that did not touch them', () => {
    const fixture = render();
    const emitted: UpdateBoardRequest[] = [];
    fixture.componentInstance.saved.subscribe((patch) => emitted.push(patch));
    button(fixture, 'Save').click();
    expect(emitted.at(-1)).not.toHaveProperty('scope');
    expect(emitted.at(-1)).not.toHaveProperty('color');
    expect(emitted.at(-1)).not.toHaveProperty('golemIds');
  });
});

it('lets the owner keep work item links without changing Azure DevOps states', () => {
  const fixture = render({
    ...shop,
    azureProjectUrl: 'https://dev.azure.com/org/project',
    syncWorkItemStates: true,
  });
  const saved: UpdateBoardRequest[] = [];
  fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
  const root = fixture.nativeElement as HTMLElement;
  const checkbox = root.querySelector<HTMLInputElement>('.work-item-states input')!;
  expect(checkbox.checked).toBe(true);
  expect(root.querySelector('#board-work-item-states')?.textContent).toContain('Resolved for QA');
  checkbox.click();
  button(fixture, 'Save').click();
  expect(saved.at(-1)?.syncWorkItemStates).toBe(false);
  expect(saved.at(-1)).not.toHaveProperty('azureProjectUrl');
});

it('offers one default per missing field and work item type without guessing a value', () => {
  const card = {
    workItemSync: { type: 'Bug', fields: ['Custom.Version', 'Custom.Reason'], revision: 1 },
  } as Board['cards'][number];
  const fixture = render({
    ...shop,
    cards: [card, card],
    azureProjectUrl: 'https://dev.azure.com/org/project',
  });
  const saved: UpdateBoardRequest[] = [];
  fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
  const root = fixture.nativeElement as HTMLElement;
  const fields = root.querySelectorAll<HTMLInputElement>('input[maxlength="255"]');
  expect(fields).toHaveLength(2);
  expect(fields[0]!.value).toBe('');
  fields[0]!.value = 'Build 15';
  fields[0]!.dispatchEvent(new Event('input'));
  button(fixture, 'Save').click();
  expect(saved.at(-1)?.resolutionDefaults).toEqual([
    { type: 'Bug', field: 'Custom.Version', value: 'Build 15' },
  ]);
});
