import { TestBed, type ComponentFixture } from '@angular/core/testing';
import {
  messageMaxLength,
  type Board,
  type BoardCard,
  type Bot,
  type ChatMessage,
} from '@fauve/shared';
import { Subject, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newCardDraft } from '@/modules/bots/core/rules/board-view';
import {
  BoardCardDialog,
  type CardCreate,
  type CardMove,
  type SendCardMessage,
} from '@/modules/bots/presentation/board-card-dialog/board-card-dialog.component';

const at = '2026-11-25T10:00:00.000Z';
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

function card(id: string, patch: Partial<BoardCard> = {}): BoardCard {
  return {
    id,
    boardId: 'shop',
    title: id,
    description: '',
    column: 'todo',
    priority: 'normal',
    tags: [],
    golemId: builder,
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

function board(cards: BoardCard[]): Board {
  return {
    id: 'shop',
    name: 'Shop',
    description: '',
    context: '',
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
    cards,
  };
}

function render(shown: BoardCard, cards: BoardCard[]): ComponentFixture<BoardCardDialog> {
  TestBed.configureTestingModule({ imports: [BoardCardDialog] });
  const fixture = TestBed.createComponent(BoardCardDialog);
  fixture.componentRef.setInput('card', shown);
  fixture.componentRef.setInput('board', board(cards));
  fixture.componentRef.setInput('golems', [{ id: builder, name: 'Builder' } as Bot]);
  fixture.detectChanges();
  return fixture;
}

function root(fixture: ComponentFixture<BoardCardDialog>): HTMLElement {
  return fixture.nativeElement as HTMLElement;
}

function button(fixture: ComponentFixture<BoardCardDialog>, label: string): HTMLButtonElement {
  const found = [...root(fixture).querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (found === undefined) {
    throw new Error(`No button ${label}`);
  }
  return found;
}

function combobox(fixture: ComponentFixture<BoardCardDialog>, name: string): HTMLElement {
  const found = root(fixture).querySelector<HTMLElement>(`[role="combobox"][aria-label="${name}"]`);
  if (found === null) {
    throw new Error(`No ${name} field`);
  }
  return found;
}

function typeTag(fixture: ComponentFixture<BoardCardDialog>, name: string): void {
  const field = combobox(fixture, 'Find or add a tag') as HTMLInputElement;
  field.value = name;
  field.dispatchEvent(new Event('input'));
  fixture.detectChanges();
}

function pick(fixture: ComponentFixture<BoardCardDialog>, name: string, label: string): void {
  combobox(fixture, name).click();
  fixture.detectChanges();
  const option = [...root(fixture).querySelectorAll<HTMLElement>('[role="option"]')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (option === undefined) {
    throw new Error(`No ${label} in ${name}`);
  }
  option.click();
  fixture.detectChanges();
}

afterEach(() => vi.restoreAllMocks());

describe('BoardCardDialog', () => {
  it('previews a reason, preserves the draft on refresh and sends it with a move', () => {
    const item = card('Invoice', { reason: 'Ready' });
    const fixture = render(item, [item]);
    const moves: CardMove[] = [];
    fixture.componentInstance.moved.subscribe((move) => moves.push(move));
    pick(fixture, 'Column', 'Blocked');
    const area = root(fixture).querySelector<HTMLTextAreaElement>('.reason textarea')!;
    expect(area.value).toBe('');
    area.value = 'Need **approval**';
    area.dispatchEvent(new Event('input'));
    fixture.componentRef.setInput('card', { ...item });
    fixture.detectChanges();
    button(fixture, 'Preview').click();
    fixture.detectChanges();
    expect(root(fixture).querySelector('.reason strong')?.textContent).toBe('approval');
    button(fixture, 'Move').click();
    expect(moves).toEqual([{ column: 'blocked', position: 0, reason: 'Need **approval**' }]);
  });

  it('can clear a saved reason without changing the task', () => {
    const item = card('Invoice', { reason: '**Waiting**' });
    const fixture = render(item, [item]);
    const saved: { patch: object }[] = [];
    fixture.componentInstance.saved.subscribe((change) => saved.push(change));
    expect(root(fixture).querySelector('.reason strong')?.textContent).toBe('Waiting');
    button(fixture, 'Edit').click();
    fixture.detectChanges();
    const area = root(fixture).querySelector<HTMLTextAreaElement>('.reason textarea')!;
    area.value = '';
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(fixture, 'Save').click();
    expect(saved[0]?.patch).toMatchObject({ reason: '', description: '' });
  });

  it('only replaces unreadable dependencies after review', () => {
    const item = card('Blocked', { dependenciesInvalid: true });
    const fixture = render(item, [item]);
    const saved: { patch: object }[] = [];
    fixture.componentInstance.saved.subscribe((change) => saved.push(change));
    expect(root(fixture).textContent).toContain('Some dependencies could not be read');
    button(fixture, 'Save').click();
    expect(saved[0]?.patch).not.toHaveProperty('dependsOn');
    root(fixture).querySelector<HTMLInputElement>('.waits input[type=checkbox]')!.click();
    fixture.detectChanges();
    button(fixture, 'Save').click();
    expect(saved[1]?.patch).toMatchObject({ dependsOn: [], repairDependencies: true });
  });

  it('keeps an older long task visible and edits other fields without resubmitting its preview', () => {
    const originalDescription = 'x'.repeat(4319) + ' FIN.';
    const item = card('Long', { description: 'x'.repeat(3999) + '…', originalDescription });
    const fixture = render(item, [item]);
    expect(root(fixture).querySelector('.task-preview')?.textContent).toContain('FIN.');
    const saved: { patch: object }[] = [];
    fixture.componentInstance.saved.subscribe((change) => saved.push(change));
    button(fixture, 'Save').click();
    expect(saved).toHaveLength(1);
    expect(saved[0]?.patch).not.toHaveProperty('description');
    button(fixture, 'Edit').click();
    fixture.detectChanges();
    const area = root(fixture).querySelector<HTMLTextAreaElement>('form.edit textarea')!;
    expect(area.value).toBe(originalDescription);
    area.value = originalDescription.slice(1);
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(button(fixture, 'Save').disabled).toBe(true);
    area.value = 'Shorter';
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(fixture, 'Save').click();
    expect(saved[1]?.patch).toMatchObject({ description: 'Shorter' });
  });

  it('shows linked PRs and offers a checked move while merges are pending', () => {
    const item = card('cart', { column: 'review', pullRequests: ['org/shop#12', 'org/shop#13'] });
    const fixture = render(item, [item]);
    const links = [...root(fixture).querySelectorAll<HTMLAnchorElement>('.run a')];
    expect(links.map((link) => [link.textContent?.trim(), link.href])).toEqual([
      ['org/shop#12', 'https://github.com/org/shop/pull/12'],
      ['org/shop#13', 'https://github.com/org/shop/pull/13'],
    ]);
    expect(button(fixture, 'Move to Done').disabled).toBe(false);
    fixture.componentRef.setInput('board', { ...board([item]), requirePrMerge: false });
    fixture.detectChanges();
    expect(button(fixture, 'Approve').disabled).toBe(false);
  });

  it('lets the owner resolve two missing repositories without forcing Done or replacing the other links', () => {
    const item = card('CI', {
      column: 'review',
      pullRequests: ['org/shop#676', '#117', '#400', 'org/shop#654'],
    });
    const fixture = render(item, [item]);
    const saved: { patch: object }[] = [];
    fixture.componentInstance.saved.subscribe((change) => saved.push(change));
    const host = root(fixture);
    expect(host.textContent).not.toContain('will move to Done automatically');
    const type = (selector: string, value: string) => {
      const field = host.querySelector<HTMLInputElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    type('.pr-repair input', 'https://github.com/team/api/pull/118');
    expect(button(fixture, 'Save').disabled).toBe(true);
    type('.pr-repair input', 'https://github.com/Team/API/pull/117');
    host.querySelectorAll<HTMLInputElement>('.pr-repair input[type=checkbox]')[1]!.click();
    fixture.detectChanges();
    type('.pr-add input', 'team/mobile#1, https://github.com/team/web/pull/2');
    button(fixture, 'Save').click();
    expect(saved[0]?.patch).toMatchObject({
      addPullRequests: ['team/mobile#1', 'team/web#2'],
      repairPullRequests: {
        updatedAt: at,
        runCount: 0,
        resolutions: { '#117': 'team/api#117', '#400': null },
      },
    });
  });

  it('resolves short numbers only with a valid board repository and keeps the references readable', () => {
    const item = card('Cart', { column: 'todo', pullRequests: ['#23', 'bad/../path#1'] });
    const fixture = render(item, [item]);
    const links = () => [...root(fixture).querySelectorAll<HTMLAnchorElement>('.run a')];
    expect(root(fixture).textContent).toContain('#23');
    expect(links()).toHaveLength(0);
    fixture.componentRef.setInput('board', { ...board([item]), pullRequestRepo: 'team/shop' });
    fixture.detectChanges();
    expect(links().map((a) => a.href)).toEqual(['https://github.com/team/shop/pull/23']);
  });

  it('discards an unfinished correction when a live refresh resolves that number', () => {
    const item = card('CI', { column: 'review', pullRequests: ['#117'] });
    const fixture = render(item, [item]);
    const field = root(fixture).querySelector<HTMLInputElement>('.pr-repair input')!;
    field.value = 'incomplete';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(button(fixture, 'Save').disabled).toBe(true);
    fixture.componentRef.setInput('card', { ...item, pullRequests: ['team/shop#117'] });
    fixture.detectChanges();
    expect(root(fixture).querySelector('.pr-repair')).toBeNull();
    expect(button(fixture, 'Save').disabled).toBe(false);
    const saved: { patch: object }[] = [];
    fixture.componentInstance.saved.subscribe((change) => saved.push(change));
    button(fixture, 'Save').click();
    expect(saved[0]?.patch).not.toHaveProperty('repairPullRequests');
  });

  it('links a number to no repository when the card has pull requests in another one', () => {
    const item = card('Cart', { column: 'review', pullRequests: ['team/api#622', '#622'] });
    const fixture = render(item, [item]);
    fixture.componentRef.setInput('board', { ...board([item]), pullRequestRepo: 'team/shop' });
    fixture.detectChanges();
    const links = [...root(fixture).querySelectorAll<HTMLAnchorElement>('.run a')];
    expect(links.map((a) => a.href)).toEqual(['https://github.com/team/api/pull/622']);
    expect(root(fixture).textContent).not.toContain('team/shop#622');
  });

  it('links a number to no repository when the checkouts of the card do not tell which', () => {
    const item = card('Cart', { column: 'review', pullRequests: ['#622'], checkedOut: true });
    const fixture = render(item, [item]);
    fixture.componentRef.setInput('board', { ...board([item]), pullRequestRepo: 'team/shop' });
    fixture.detectChanges();
    expect(root(fixture).querySelectorAll('.run a')).toHaveLength(0);
    expect(root(fixture).textContent).toContain('#622');
    expect(root(fixture).textContent).not.toContain('team/shop#622');
  });

  it('fills in a new card in create mode and sends it with Add card, not Save', () => {
    const fixture = render(newCardDraft('shop'), [card('Schema')]);
    fixture.componentRef.setInput('mode', 'create');
    fixture.detectChanges();
    const created: CardCreate[] = [];
    let saved = 0;
    fixture.componentInstance.created.subscribe((entry) => created.push(entry));
    fixture.componentInstance.saved.subscribe(() => (saved += 1));

    expect(root(fixture).querySelector('h2')?.textContent?.trim()).toBe('New card');
    expect(root(fixture).querySelector('section.run')).toBeNull();
    expect(root(fixture).querySelector('section.move')).toBeNull();
    expect(root(fixture).textContent).not.toContain('Save');
    combobox(fixture, 'Column').click();
    fixture.detectChanges();
    expect(
      [...root(fixture).querySelectorAll('[role="option"]:not(fauve-tag-tray *)')].map((entry) =>
        entry.textContent?.trim(),
      ),
    ).toEqual(['Backlog', 'To do']);
    combobox(fixture, 'Column').click();
    fixture.detectChanges();

    const title = root(fixture).querySelector<HTMLInputElement>('form.edit input');
    if (title === null) {
      throw new Error('no title field');
    }
    title.value = 'Payments';
    title.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    pick(fixture, 'Priority', 'Urgent');
    typeTag(fixture, 'waiting');
    pick(fixture, 'Column', 'To do');
    expect(root(fixture).querySelector('.status')?.textContent?.trim()).toBe('To do');
    button(fixture, 'Add card').click();
    fixture.detectChanges();

    expect(saved).toBe(0);
    expect(created).toEqual([
      {
        request: {
          title: 'Payments',
          description: '',
          column: 'todo',
          priority: 'urgent',
          tags: ['waiting'],
          golemId: null,
          dependsOn: [],
        },
        add: [],
      },
    ]);
  });

  it('lists the sketches on the card, opens one, starts a new one, and waits for a saved card', () => {
    const shown = card('Schema');
    const fixture = render(shown, [shown]);
    expect(root(fixture).textContent).toContain('No sketch on this card.');
    fixture.componentRef.setInput('sketches', [
      {
        id: 's1',
        title: 'Tables',
        boardId: 'shop',
        boardName: 'Shop',
        cardId: 'Schema',
        cardTitle: 'Schema',
        screenshotId: null,
        mode: null,
        golemId: null,
        diagram: '',
        diagramStatus: null,
        diagramError: null,
        createdAt: '2026-11-26T10:00:00.000Z',
        updatedAt: '2026-11-26T10:00:00.000Z',
      },
    ]);
    fixture.detectChanges();
    const opened: string[] = [];
    let added = 0;
    fixture.componentInstance.sketchOpened.subscribe((id) => opened.push(id));
    fixture.componentInstance.sketchAdded.subscribe(() => (added += 1));

    button(fixture, 'Tables').click();
    button(fixture, 'New sketch').click();
    expect([opened, added]).toEqual([['s1'], 1]);

    const area = root(fixture).querySelector<HTMLTextAreaElement>('form.edit textarea');
    if (area === null) {
      throw new Error('no task field');
    }
    area.value = 'Changed';
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(button(fixture, 'Tables').disabled).toBe(true);
    expect(button(fixture, 'New sketch').disabled).toBe(true);
    expect(root(fixture).textContent).toContain('Save the card to open a sketch.');
  });

  it('starts the card channel when the card has a golem, and opens the one it has', () => {
    const shown = card('Schema');
    const fixture = render(shown, [shown]);
    let started = 0;
    const opened: string[] = [];
    fixture.componentInstance.channelStarted.subscribe(() => (started += 1));
    fixture.componentInstance.channelOpened.subscribe((id) => opened.push(id));

    expect(() => button(fixture, 'Open channel')).toThrow();
    button(fixture, 'Start channel').click();
    expect(started).toBe(1);

    fixture.componentRef.setInput('channel', {
      id: 'c1',
      title: 'Schema',
      state: 'active',
      bearerId: builder,
      participants: [builder],
      boardId: 'shop',
      cardId: 'Schema',
      cardTitle: 'Schema',
      running: false,
      working: [],
      messageCount: 1,
      createdAt: at,
      updatedAt: at,
    });
    fixture.detectChanges();
    expect(() => button(fixture, 'Start channel')).toThrow();
    button(fixture, 'Open channel').click();
    expect(opened).toEqual(['c1']);
  });

  it('offers no channel to a card with no golem', () => {
    const shown = card('Schema', { golemId: null });
    const fixture = render(shown, [shown]);

    expect(button(fixture, 'Start channel').disabled).toBe(true);
    expect(root(fixture).textContent).toContain('Pick an agent and save to start a channel.');
  });

  it('keeps typed changes when the card comes back from a refresh, until they are saved', () => {
    const first = card('Schema', { description: 'Old task' });
    const fixture = render(first, [first]);
    button(fixture, 'Edit').click();
    fixture.detectChanges();
    const area = root(fixture).querySelector<HTMLTextAreaElement>('form.edit textarea');
    if (area === null) {
      throw new Error('no task field');
    }
    area.value = 'New task';
    area.dispatchEvent(new Event('input'));

    fixture.componentRef.setInput('card', { ...first, runCount: 1 });
    fixture.detectChanges();
    expect(area.value).toBe('New task');

    const saved: unknown[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
    button(fixture, 'Save').click();
    expect(saved).toEqual([
      { patch: expect.objectContaining({ description: 'New task' }), add: [], remove: [] },
    ]);
  });

  it('opens the task rendered from its markdown, and Edit shows the raw text', () => {
    const shown = card('Schema', {
      description: "**À lire d'abord**\n\n## Contexte\n\nRun `pnpm test`.",
    });
    const fixture = render(shown, [shown]);
    const preview = root(fixture).querySelector('.task-preview');
    expect(root(fixture).querySelector('form.edit textarea')).toBeNull();
    expect(preview?.querySelector('strong')?.textContent).toBe("À lire d'abord");
    expect(preview?.querySelector('h2')?.textContent).toBe('Contexte');
    expect(preview?.querySelector('code')?.textContent).toBe('pnpm test');
    expect(preview?.textContent).not.toContain('**');

    button(fixture, 'Edit').click();
    fixture.detectChanges();
    const area = root(fixture).querySelector<HTMLTextAreaElement>('form.edit textarea');
    expect(area?.value).toBe(shown.description);
    expect(root(fixture).querySelector('.task-preview')).toBeNull();

    if (area === null) {
      throw new Error('no task field');
    }
    area.value = '# Nouveau';
    area.dispatchEvent(new Event('input'));
    button(fixture, 'Preview').click();
    fixture.detectChanges();
    expect(root(fixture).querySelector('.task-preview h1')?.textContent).toBe('Nouveau');
  });

  it('keeps the task field for a card with no task, and offers no Edit on a running card', () => {
    const empty = card('Empty');
    const fixture = render(empty, [empty]);
    const area = root(fixture).querySelector<HTMLTextAreaElement>('form.edit textarea');
    if (area === null) {
      throw new Error('no task field');
    }
    expect(() => button(fixture, 'Edit')).toThrow();
    area.value = '**Draft**';
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(root(fixture).querySelector('form.edit textarea')).toBe(area);
    button(fixture, 'Preview').click();
    fixture.detectChanges();
    expect(root(fixture).querySelector('.task-preview strong')?.textContent).toBe('Draft');

    fixture.componentRef.setInput('card', card('Busy', { column: 'running', description: '# Go' }));
    fixture.detectChanges();
    expect(root(fixture).querySelector('.task-preview h1')?.textContent).toBe('Go');
    expect(() => button(fixture, 'Edit')).toThrow();
  });

  it('shows a checkout queue without claiming a worker has started', () => {
    const queued = card('Schema', {
      column: 'running',
      runCount: 1,
      lastRun: {
        startedAt: at,
        finishedAt: null,
        result: null,
        error: null,
        assistantMessageId: null,
        checkoutQueued: true,
        waitingFor: null,
      },
    });
    const fixture = render(queued, [queued]);
    fixture.componentRef.setInput('sendMessage', () => new Subject<ChatMessage>());
    fixture.detectChanges();
    const text = root(fixture).textContent ?? '';
    expect(text).toContain('Waiting for the worktree');
    expect(text).not.toContain('is working on this card');
    expect(text).not.toContain('Message Builder');
    expect(button(fixture, 'Stop waiting')).toBeTruthy();
  });

  it('says a waiting card stays in progress until its session is done, with Stop waiting', () => {
    const waiting = card('Schema', {
      column: 'running',
      runCount: 1,
      lastRun: {
        startedAt: at,
        finishedAt: null,
        result: 'Started a /ship session on fix/cart.',
        error: null,
        assistantMessageId: null,
        waitingFor: 'the /ship session on fix/cart, no pull request yet',
      },
    });
    const fixture = render(waiting, [waiting]);
    fixture.componentRef.setInput('sendMessage', () => new Subject<ChatMessage>());
    fixture.detectChanges();
    const stopped: unknown[] = [];
    fixture.componentInstance.stopped.subscribe(() => stopped.push(true));

    const text = root(fixture).textContent ?? '';
    expect(text).toContain('Builder started work that is still going:');
    expect(text).toContain('the /ship session on fix/cart, no pull request yet');
    expect(text).toContain('The card moves to Review once it is done');
    expect(text).not.toContain('is working on this card');
    expect(text).not.toContain('Message Builder');
    button(fixture, 'Stop waiting').click();
    expect(stopped).toEqual([true]);
  });

  it('opens a link of the report in the system browser, never in the app', () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const reviewed = card('Schema', {
      column: 'review',
      runCount: 1,
      lastRun: {
        startedAt: at,
        finishedAt: at,
        result: 'Opened [the pull request](https://github.com/acme/shop/pull/7).',
        error: null,
        assistantMessageId: null,
        waitingFor: null,
      },
    });
    const fixture = render(reviewed, [reviewed]);
    const link = root(fixture).querySelector<HTMLAnchorElement>('.rich a[href]');
    if (link === null) {
      throw new Error('no link in the report');
    }
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(opened).toHaveBeenCalledWith(
      'https://github.com/acme/shop/pull/7',
      '_blank',
      'noopener',
    );
  });

  it('moves the card from the keyboard: up, down, and to another column', () => {
    const cards = [
      card('First', { position: 0 }),
      card('Second', { position: 1 }),
      card('Done', { column: 'done', position: 0 }),
    ];
    const fixture = render(cards[1] as BoardCard, cards);
    const moves: CardMove[] = [];
    fixture.componentInstance.moved.subscribe((move) => moves.push(move));

    expect(button(fixture, 'Move down').disabled).toBe(true);
    button(fixture, 'Move up').click();
    pick(fixture, 'Column', 'Done');
    expect(moves).toHaveLength(1);
    fixture.detectChanges();
    button(fixture, 'Move').click();

    expect(moves).toEqual([
      { column: 'todo', position: 0 },
      { column: 'done', position: 1 },
    ]);
  });

  it('saves the golem and priority picked in their dropdowns', () => {
    const only = card('Schema');
    const fixture = render(only, [only]);
    const saved: unknown[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));

    pick(fixture, 'Agent', 'No agent');
    pick(fixture, 'Priority', 'Urgent');
    button(fixture, 'Save').click();

    expect(saved).toEqual([
      expect.objectContaining({
        patch: expect.objectContaining({ golemId: null, priority: 'urgent' }),
      }),
    ]);
  });

  it('saves the tags lit in the side panel, with the one still being typed', () => {
    const only = card('Schema', { tags: ['idea'] });
    const fixture = render(only, [only, card('Cart', { tags: ['design'] })]);
    const saved: unknown[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));
    const tag = (name: string): HTMLElement | undefined =>
      [...root(fixture).querySelectorAll<HTMLElement>('fauve-tag-tray [role="option"]')].find(
        (entry) => entry.textContent?.trim() === name,
      );
    const lit = (): (string | undefined)[] =>
      [...root(fixture).querySelectorAll('.meta fauve-tag-sigil')].map((entry) =>
        entry.textContent?.trim(),
      );
    expect(lit()).toEqual(['idea']);
    expect(tag('idea')?.getAttribute('aria-selected')).toBe('true');

    for (const name of ['idea', 'ready', 'design']) {
      tag(name)?.click();
      fixture.detectChanges();
    }
    expect(lit()).toEqual(['ready', 'design']);
    typeTag(fixture, ' phone ');
    button(fixture, 'Save').click();

    expect(saved).toEqual([
      expect.objectContaining({
        patch: expect.objectContaining({ tags: ['ready', 'design', 'phone'] }),
      }),
    ]);
  });

  it('leaves the tags out of a save that did not change them, which an older gateway refuses', () => {
    const only = card('Schema', { tags: ['idea'] });
    const fixture = render(only, [only]);
    const saved: { patch: object }[] = [];
    fixture.componentInstance.saved.subscribe((change) => saved.push(change));

    const title = root(fixture).querySelector<HTMLInputElement>('form.edit input');
    if (title === null) {
      throw new Error('no title field');
    }
    title.value = 'Schemas';
    title.dispatchEvent(new Event('input'));
    fixture.componentRef.setInput('card', { ...only, tags: ['idea', 'bug'] });
    fixture.detectChanges();
    expect(root(fixture).querySelectorAll('.meta fauve-tag-sigil')).toHaveLength(2);
    button(fixture, 'Save').click();

    expect(saved).toHaveLength(1);
    expect(saved[0]?.patch).toMatchObject({ title: 'Schemas' });
    expect(saved[0]?.patch).not.toHaveProperty('tags');
  });

  describe('saving a changed list of tags', () => {
    const open = (tags: string[]) => {
      const only = card('Schema', { tags });
      const fixture = render(only, [only]);
      const patches: object[] = [];
      fixture.componentInstance.saved.subscribe(({ patch }) => patches.push(patch));
      return {
        only,
        fixture,
        patches,
        toggle: (name: string) => pick(fixture, 'Find or add a tag', name),
        save: () => button(fixture, 'Save').click(),
      };
    };

    it('sends an empty list once every tag is put out', () => {
      const { patches, toggle, save } = open(['idea']);
      toggle('idea');
      save();
      expect(patches).toEqual([expect.objectContaining({ tags: [] })]);
    });

    it('sends the same tags in another order', () => {
      const { patches, toggle, save } = open(['idea', 'bug']);
      toggle('idea');
      toggle('idea');
      save();
      expect(patches).toEqual([expect.objectContaining({ tags: ['bug', 'idea'] })]);
    });

    it('sends a tag put out again before the card shows the first save', () => {
      const { patches, toggle, save } = open(['idea']);
      toggle('ready');
      save();
      toggle('ready');
      save();
      expect(patches).toEqual([
        expect.objectContaining({ tags: ['idea', 'ready'] }),
        expect.objectContaining({ tags: ['idea'] }),
      ]);
    });

    it('keeps a tag a golem added while the owner lit one and put it out', () => {
      const { only, fixture, patches, toggle, save } = open(['idea']);
      toggle('ready');
      fixture.componentRef.setInput('card', { ...only, tags: ['idea', 'bug'] });
      fixture.detectChanges();
      toggle('ready');
      save();
      expect(patches).toHaveLength(1);
      expect(patches[0]).not.toHaveProperty('tags');
    });
  });

  it('leaves the tags out of a new card whose only tag was put out again', () => {
    const fixture = render({ ...newCardDraft('shop'), title: 'Payments' }, []);
    fixture.componentRef.setInput('mode', 'create');
    fixture.detectChanges();
    const created: CardCreate[] = [];
    fixture.componentInstance.created.subscribe((entry) => created.push(entry));
    const lit = (): number => root(fixture).querySelectorAll('.meta fauve-tag-sigil').length;
    pick(fixture, 'Find or add a tag', 'ready');
    expect(lit()).toBe(1);
    pick(fixture, 'Find or add a tag', 'ready');
    expect(lit()).toBe(0);
    button(fixture, 'Add card').click();

    expect(created).toHaveLength(1);
    expect(created[0]?.request).not.toHaveProperty('tags');
  });

  it('does not carry a half-typed tag to the next card', () => {
    const [first, second] = [card('Schema'), card('Export')];
    const fixture = render(first, [first, second]);
    const saved: { patch: object }[] = [];
    fixture.componentInstance.saved.subscribe((change) => saved.push(change));
    typeTag(fixture, 'des');

    fixture.componentRef.setInput('card', second);
    fixture.detectChanges();
    expect(root(fixture).querySelector<HTMLInputElement>('fauve-tag-tray input')?.value).toBe('');
    button(fixture, 'Save').click();
    expect(saved).toHaveLength(1);
    expect(saved[0]?.patch).not.toHaveProperty('tags');
  });

  it('saves nothing while the tag still being typed cannot be added', () => {
    const only = card('Schema', { tags: ['idea', 'bug', 'ready'] });
    const fixture = render(only, [only]);
    const saved: unknown[] = [];
    fixture.componentInstance.saved.subscribe((patch) => saved.push(patch));

    typeTag(fixture, 'phone');
    button(fixture, 'Save').click();
    fixture.detectChanges();

    expect(saved).toEqual([]);
    expect(root(fixture).querySelector('fauve-tag-tray')?.textContent).toContain(
      'A card holds 3 tags at most.',
    );
  });

  it('locks the tags while the card runs, and shows them', () => {
    const running = card('Schema', { column: 'running', tags: ['idea'] });
    const fixture = render(running, [running]);
    const tray = root(fixture).querySelector('fauve-tag-tray');

    expect(tray?.textContent?.trim()).toBe('idea');
    expect(tray?.querySelector('input, button, [role="option"]')).toBeNull();
    expect(root(fixture).querySelector('.meta fauve-tag-sigil')?.textContent?.trim()).toBe('idea');
  });

  it('locks the golem and priority while the card runs', () => {
    const running = card('Schema', { column: 'running' });
    const fixture = render(running, [running]);

    expect((combobox(fixture, 'Agent') as HTMLInputElement).disabled).toBe(true);
    expect((combobox(fixture, 'Priority') as HTMLButtonElement).disabled).toBe(true);
  });

  it('closes on Escape, but not from a field or over unsaved changes', () => {
    const only = card('Schema');
    const fixture = render(only, [only]);
    let closed = 0;
    fixture.componentInstance.closed.subscribe(() => (closed += 1));
    const escape = (): KeyboardEvent =>
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    const title = root(fixture).querySelector<HTMLInputElement>('form.edit input');
    title?.dispatchEvent(escape());
    expect(closed).toBe(0);
    pick(fixture, 'Column', 'Done');
    combobox(fixture, 'Column').dispatchEvent(escape());
    expect(closed).toBe(0);
    if (title !== null) {
      title.value = 'Schema v2';
      title.dispatchEvent(new Event('input'));
    }
    root(fixture).querySelector('[role="dialog"]')?.dispatchEvent(escape());
    expect(closed).toBe(0);

    button(fixture, 'Save').click();
    root(fixture).querySelector('[role="dialog"]')?.dispatchEvent(escape());
    expect(closed).toBe(1);
  });

  it('is a modal dialog named by the card title', () => {
    const only = card('Schema');
    const fixture = render(only, [only]);
    const dialog = root(fixture).querySelector('[role="dialog"]');
    const name = dialog?.getAttribute('aria-labelledby') ?? '';

    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(root(fixture).querySelector(`[id="${name}"]`)?.textContent?.trim()).toBe('Schema');
  });

  it('closes from the backdrop, but not over unsaved changes', () => {
    const only = card('Schema');
    const fixture = render(only, [only]);
    let closed = 0;
    fixture.componentInstance.closed.subscribe(() => (closed += 1));
    const backdrop = root(fixture).querySelector<HTMLElement>('.backdrop');
    const title = root(fixture).querySelector<HTMLInputElement>('form.edit input');
    if (backdrop === null || title === null) {
      throw new Error('no backdrop or title field');
    }
    title.value = 'Schema v2';
    title.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    backdrop.click();
    expect(closed).toBe(0);
    expect(root(fixture).textContent).toContain('Unsaved changes');

    button(fixture, 'Save').click();
    fixture.detectChanges();
    backdrop.click();
    expect(closed).toBe(1);
  });

  it('keeps Tab and Shift+Tab inside the dialog', () => {
    const only = card('Schema');
    const fixture = render(only, [only]);
    const close = root(fixture).querySelector<HTMLButtonElement>('button[aria-label="Close card"]');
    const save = button(fixture, 'Save');
    const dialog = root(fixture).querySelector('[role="dialog"]');
    const tab = (shiftKey: boolean): KeyboardEvent =>
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });

    save.focus();
    const forward = tab(false);
    dialog?.dispatchEvent(forward);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(close);

    const backward = tab(true);
    dialog?.dispatchEvent(backward);
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(save);
  });

  it('keeps picked files and removed ones until Save, then sends both', async () => {
    const kept = {
      id: '00000000-0000-4000-8000-0000000000aa',
      token: 'a'.repeat(32),
      name: 'wall.png',
      mime: 'image/png',
      size: 2048,
    };
    const shown = { ...card('schema', { title: 'Schema' }), attachments: [kept] };
    const fixture = render(shown, [shown]);
    expect(root(fixture).querySelector('.file')?.textContent).toContain('wall.png');
    root(fixture).querySelector<HTMLButtonElement>('[aria-label="Remove wall.png"]')?.click();
    fixture.detectChanges();
    expect(root(fixture).textContent).not.toContain('wall.png');
    expect(root(fixture).textContent).toContain('Unsaved changes');

    const picker = root(fixture).querySelector<HTMLInputElement>(
      'input[type="file"]:not([accept])',
    );
    const file = new File(['%PDF'], 'quote.pdf', { type: 'application/pdf' });
    Object.defineProperty(picker, 'files', { value: [file], configurable: true });
    picker?.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root(fixture).querySelector('.file.pending')?.textContent).toContain('quote.pdf');
    });

    const saved: { add: readonly File[]; remove: readonly string[] }[] = [];
    fixture.componentInstance.saved.subscribe((change) => saved.push(change));
    button(fixture, 'Save').click();
    fixture.detectChanges();
    expect(saved.map((change) => [change.add.map((entry) => entry.name), change.remove])).toEqual([
      [['quote.pdf'], [kept.id]],
    ]);
    expect(root(fixture).querySelector('.file.pending')).toBeNull();
  });

  it('refuses a file over 50 MB and a fourth file, in words', async () => {
    const shown = card('schema', { title: 'Schema' });
    const fixture = render(shown, [shown]);
    const picker = root(fixture).querySelector<HTMLInputElement>(
      'input[type="file"]:not([accept])',
    );
    const big = new File(['x'], 'big.zip', { type: 'application/zip' });
    Object.defineProperty(big, 'size', { value: 51 * 1024 * 1024 });
    const small = (name: string) => new File(['x'], name, { type: 'text/plain' });
    Object.defineProperty(picker, 'files', {
      value: [big, small('a.txt'), small('b.txt'), small('c.txt'), small('d.txt')],
      configurable: true,
    });
    picker?.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root(fixture).querySelectorAll('.file.pending')).toHaveLength(3);
    });
    expect(root(fixture).querySelector('.problem[role="alert"]')?.textContent).toContain(
      'big.zip is over 50 MB. A card holds 3 files at most.',
    );
    expect(button(fixture, 'Add a file').disabled).toBe(true);
  });

  it('offers no file change on a running card', () => {
    const shown = { ...card('schema', { title: 'Schema' }), column: 'running' as const };
    const fixture = render(shown, [shown]);
    expect(button(fixture, 'Add a photo').disabled).toBe(true);
    expect(button(fixture, 'Add a file').disabled).toBe(true);
  });

  describe('pasting a photo or a file', () => {
    function paste(target: Element, files: File[], text = ''): Event {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', {
        value: {
          items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
          files,
          getData: (kind: string) => (kind === 'text/plain' ? text : ''),
        },
      });
      target.dispatchEvent(event);
      return event;
    }

    function task(fixture: ComponentFixture<BoardCardDialog>): HTMLTextAreaElement {
      const found = root(fixture).querySelector<HTMLTextAreaElement>('form.edit textarea');
      if (found === null) {
        throw new Error('no task field');
      }
      return found;
    }

    it('attaches a screenshot pasted in the task under a pasted-image name, and saves it', async () => {
      const shown = card('schema', { title: 'Schema' });
      const fixture = render(shown, [shown]);
      const shot = new File(['png'], 'image.png', { type: 'image/png' });
      const event = paste(task(fixture), [shot]);
      expect(event.defaultPrevented).toBe(true);
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(root(fixture).querySelector('.file.pending .name')?.textContent).toMatch(
          /^pasted-image-\d{8}-\d{6}\.png$/,
        );
      });
      expect(root(fixture).textContent).toContain('Unsaved changes');
      const saved: { add: readonly File[] }[] = [];
      fixture.componentInstance.saved.subscribe((change) => saved.push(change));
      button(fixture, 'Save').click();
      expect(saved[0]?.add.map((file) => file.type)).toEqual(['image/png']);
    });

    it('attaches a file pasted on the dialog itself, with the limits of Add a file', async () => {
      const shown = card('schema', { title: 'Schema' });
      const fixture = render(shown, [shown]);
      const big = new File(['x'], 'big.zip', { type: 'application/zip' });
      Object.defineProperty(big, 'size', { value: 51 * 1024 * 1024 });
      const small = (name: string) => new File(['x'], name, { type: 'text/plain' });
      const dialog = root(fixture).querySelector('.card-dialog');
      if (dialog === null) {
        throw new Error('no dialog');
      }
      paste(dialog, [big, small('a.txt'), small('b.txt'), small('c.txt'), small('d.txt')]);
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(root(fixture).querySelectorAll('.file.pending')).toHaveLength(3);
      });
      expect(root(fixture).querySelector('.problem[role="alert"]')?.textContent).toContain(
        'big.zip is over 50 MB. A card holds 3 files at most.',
      );
    });

    it('leaves a paste of words to the field', () => {
      const shown = card('schema', { title: 'Schema' });
      const fixture = render(shown, [shown]);
      expect(paste(task(fixture), [], 'plain words').defaultPrevented).toBe(false);
      fixture.detectChanges();
      expect(root(fixture).querySelector('.file.pending')).toBeNull();
    });

    it('takes no pasted file on a running card or in the run feedback field', async () => {
      const running = { ...card('schema', { title: 'Schema' }), column: 'running' as const };
      const fixture = render(running, [running]);
      const pdf = new File(['%PDF'], 'quote.pdf', { type: 'application/pdf' });
      expect(paste(task(fixture), [pdf]).defaultPrevented).toBe(false);

      const review = { ...card('schema', { title: 'Schema' }), column: 'review' as const };
      fixture.componentRef.setInput('card', review);
      fixture.detectChanges();
      const feedback = root(fixture).querySelector('form.feedback textarea');
      if (feedback === null) {
        throw new Error('no feedback field');
      }
      expect(paste(feedback, [pdf]).defaultPrevented).toBe(false);
      await fixture.whenStable();
      fixture.detectChanges();
      expect(root(fixture).querySelector('.file.pending')).toBeNull();
    });
  });

  describe('a message to the running golem', () => {
    function running(): {
      fixture: ComponentFixture<BoardCardDialog>;
      sent: [string, string][];
      answer: Subject<ChatMessage>;
    } {
      const shown = card('Schema', { column: 'running' });
      const fixture = render(shown, [shown]);
      const sent: [string, string][] = [];
      const answer = new Subject<ChatMessage>();
      const send: SendCardMessage = (cardId, content): Observable<ChatMessage> => {
        sent.push([cardId, content]);
        return answer;
      };
      fixture.componentRef.setInput('sendMessage', send);
      fixture.detectChanges();
      return { fixture, sent, answer };
    }

    function field(fixture: ComponentFixture<BoardCardDialog>): HTMLTextAreaElement {
      const found = [...root(fixture).querySelectorAll('label')]
        .find((entry) => entry.textContent?.includes('Message Builder'))
        ?.querySelector('textarea');
      if (found === null || found === undefined) {
        throw new Error('No message field');
      }
      return found;
    }

    function type(fixture: ComponentFixture<BoardCardDialog>, text: string): void {
      const area = field(fixture);
      area.value = text;
      area.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }

    it('shows only on a running card, beside Stop and Follow in the chat', () => {
      const idle = card('Schema');
      const fixture = render(idle, [idle]);
      fixture.componentRef.setInput('sendMessage', () => new Subject<ChatMessage>());
      fixture.detectChanges();
      expect(root(fixture).textContent).not.toContain('Message Builder');

      fixture.componentRef.setInput('card', { ...idle, column: 'running' });
      fixture.detectChanges();
      expect(field(fixture).maxLength).toBe(messageMaxLength);
      expect(button(fixture, 'Stop')).toBeTruthy();
      expect(button(fixture, 'Follow in the chat')).toBeTruthy();
      expect(button(fixture, 'Send').disabled).toBe(true);
    });

    it('sends the text, shows it is on its way, then clears it and says it was sent', () => {
      const { fixture, sent, answer } = running();
      type(fixture, '  Use the v2 table ');
      button(fixture, 'Send').click();
      fixture.detectChanges();

      expect(sent).toEqual([['Schema', 'Use the v2 table']]);
      expect(button(fixture, 'Sending…').disabled).toBe(true);

      answer.next({
        id: 'm1',
        botId: builder,
        role: 'user',
        content: 'Use the v2 table',
        createdAt: at,
        sourceDeviceId: null,
        screenshotId: null,
      });
      fixture.detectChanges();

      expect(field(fixture).value).toBe('');
      expect(root(fixture).querySelector('[role="status"].sent')?.textContent?.trim()).toBe(
        'Sent to Builder.',
      );
      expect(root(fixture).querySelector('.message [role="alert"]')).toBeNull();
    });

    it('keeps the text and shows the gateway’s sentence when the golem cannot take it', () => {
      const { fixture, answer } = running();
      type(fixture, 'Use the v2 table');
      button(fixture, 'Send').click();
      answer.error(new Error('The card is not running'));
      fixture.detectChanges();

      expect(field(fixture).value).toBe('Use the v2 table');
      expect(root(fixture).querySelector('.message [role="alert"]')?.textContent?.trim()).toBe(
        'The card is not running',
      );
      expect(button(fixture, 'Send').disabled).toBe(false);
    });

    it('keeps Escape in the field from closing the card', () => {
      const { fixture } = running();
      let closed = 0;
      fixture.componentInstance.closed.subscribe(() => (closed += 1));
      type(fixture, 'Half a thought');
      field(fixture).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      expect(closed).toBe(0);
      expect(field(fixture).value).toBe('Half a thought');
    });

    it('keeps Tab inside the dialog with the form in it', () => {
      const { fixture } = running();
      const close = root(fixture).querySelector<HTMLButtonElement>(
        'button[aria-label="Close card"]',
      );
      const dialog = root(fixture).querySelector('[role="dialog"]');
      type(fixture, 'Hi');
      const send = button(fixture, 'Send');
      send.focus();
      const stops = [...root(fixture).querySelectorAll<HTMLElement>('.card-dialog button')];
      expect(stops).toContain(send);
      const last = [...root(fixture).querySelectorAll<HTMLElement>('.card-dialog button')]
        .filter((entry) => !(entry as HTMLButtonElement).disabled)
        .at(-1);
      last?.focus();
      const forward = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      dialog?.dispatchEvent(forward);
      expect(forward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(close);
    });
  });

  describe('Waits for', () => {
    const waitRows = (fixture: ComponentFixture<BoardCardDialog>): string[] =>
      [...root(fixture).querySelectorAll('.waits .wait')].map((row) =>
        [...row.querySelectorAll('.wait-title, .wait-state')]
          .map((part) => part.textContent?.trim())
          .join(' '),
      );
    const remove = (fixture: ComponentFixture<BoardCardDialog>, title: string): HTMLButtonElement =>
      root(fixture).querySelector<HTMLButtonElement>(
        `.waits button[aria-label="Stop waiting for ${title}"]`,
      )!;
    const pickerRows = (): string[] =>
      [...document.querySelectorAll('fauve-waits-for-picker .row')].map((row) =>
        [...row.querySelectorAll('.title, .status')]
          .map((part) => part.textContent?.trim())
          .join(' '),
      );
    const pickerBox = (title: string): HTMLInputElement =>
      [...document.querySelectorAll<HTMLLabelElement>('fauve-waits-for-picker .row')]
        .find((row) => row.textContent?.includes(title))!
        .querySelector('input')!;
    const pickerButton = (label: string): HTMLButtonElement =>
      [...document.querySelectorAll<HTMLButtonElement>('fauve-waits-for-picker button')].find(
        (entry) => entry.textContent?.trim() === label,
      )!;

    it('says Nothing when the card waits for no card, and has no checkbox list', () => {
      const only = card('Schema');
      const fixture = render(only, [only, card('Seed')]);
      expect(root(fixture).querySelector('.waits')?.textContent).toContain('Nothing');
      expect(root(fixture).querySelector('.waits input[type="checkbox"]')).toBeNull();
      expect(button(fixture, 'Choose cards…').disabled).toBe(false);
    });

    it('shows each waited card with its whole title on hover, done and archived ones included', () => {
      const long = 'Write the database schema for orders, refunds and the loyalty points';
      const shown = card('Ship', { dependsOn: ['schema', 'seed', 'old', 'gone'] });
      const fixture = render(shown, [
        shown,
        card('schema', { title: long }),
        card('seed', { title: 'Seed data', column: 'done' }),
      ]);
      fixture.componentRef.setInput('archivedCards', [
        card('old', { title: 'Old spike', column: 'review', archivedAt: at }),
      ]);
      fixture.detectChanges();

      expect(waitRows(fixture)).toEqual([
        long,
        'Seed data Done',
        'Old spike Archived',
        'A card no longer on the board',
      ]);
      expect(root(fixture).querySelector('.waits .wait')?.getAttribute('title')).toBe(long);
      expect(root(fixture).querySelector('.waits')?.textContent).not.toContain('Nothing');
    });

    it('takes a card off with its x, done and archived ones too, and Save sends the rest', () => {
      const shown = card('Ship', { dependsOn: ['schema', 'seed', 'old'] });
      const fixture = render(shown, [
        shown,
        card('schema', { title: 'Schema' }),
        card('seed', { title: 'Seed data', column: 'done' }),
      ]);
      fixture.componentRef.setInput('archivedCards', [
        card('old', { title: 'Old spike', archivedAt: at }),
      ]);
      fixture.detectChanges();
      const saved: unknown[] = [];
      fixture.componentInstance.saved.subscribe((entry) => saved.push(entry));

      remove(fixture, 'Seed data').click();
      fixture.detectChanges();
      remove(fixture, 'Old spike').click();
      fixture.detectChanges();
      expect(waitRows(fixture)).toEqual(['Schema']);
      expect(root(fixture).querySelector('.unsaved')?.textContent).toBe('Unsaved changes');

      button(fixture, 'Save').click();
      expect(saved).toEqual([
        expect.objectContaining({ patch: expect.objectContaining({ dependsOn: ['schema'] }) }),
      ]);
    });

    it('picks from the open cards of the board only, and Apply changes the card until Save', () => {
      const shown = card('Ship', { dependsOn: ['seed'] });
      const fixture = render(shown, [
        shown,
        card('schema', { title: 'Schema', column: 'backlog' }),
        card('seed', { title: 'Seed data', column: 'done' }),
        card('checkout', { title: 'Checkout', column: 'review' }),
        card('after', { title: 'After ship', dependsOn: ['Ship'] }),
      ]);
      const saved: unknown[] = [];
      fixture.componentInstance.saved.subscribe((entry) => saved.push(entry));

      button(fixture, 'Choose cards…').click();
      fixture.detectChanges();
      TestBed.tick();
      expect(pickerRows()).toEqual(['Schema Backlog', 'Checkout Review']);
      pickerBox('Checkout').click();
      fixture.detectChanges();
      pickerButton('Apply').click();
      fixture.detectChanges();

      expect(document.querySelector('fauve-waits-for-picker')).toBeNull();
      expect(waitRows(fixture)).toEqual(['Seed data Done', 'Checkout']);
      expect(root(fixture).querySelector('.unsaved')?.textContent).toBe('Unsaved changes');
      expect(saved).toEqual([]);

      button(fixture, 'Save').click();
      expect(saved).toEqual([
        expect.objectContaining({
          patch: expect.objectContaining({ dependsOn: ['seed', 'checkout'] }),
        }),
      ]);
    });

    it('leaves the card as it was on Cancel, and Escape in the picker keeps the card open', () => {
      const shown = card('Ship', { dependsOn: ['schema'] });
      const fixture = render(shown, [shown, card('schema', { title: 'Schema' })]);
      let closed = 0;
      fixture.componentInstance.closed.subscribe(() => (closed += 1));

      button(fixture, 'Choose cards…').click();
      fixture.detectChanges();
      pickerBox('Schema').click();
      pickerButton('Cancel').click();
      fixture.detectChanges();
      expect(waitRows(fixture)).toEqual(['Schema']);
      expect(root(fixture).querySelector('.unsaved')?.textContent).toBe('');

      button(fixture, 'Choose cards…').click();
      fixture.detectChanges();
      document
        .querySelector('fauve-waits-for-picker .picker')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(document.querySelector('fauve-waits-for-picker')).toBeNull();
      expect(closed).toBe(0);
    });

    it('sends the cards picked with a new card', () => {
      const fixture = render(newCardDraft('shop'), [card('Schema')]);
      fixture.componentRef.setInput('mode', 'create');
      fixture.detectChanges();
      const created: CardCreate[] = [];
      fixture.componentInstance.created.subscribe((entry) => created.push(entry));

      button(fixture, 'Choose cards…').click();
      fixture.detectChanges();
      expect(pickerRows()).toEqual(['Schema To do']);
      pickerBox('Schema').click();
      pickerButton('Apply').click();
      fixture.detectChanges();
      const field = root(fixture).querySelector<HTMLInputElement>('form.edit input')!;
      field.value = 'Payments';
      field.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      button(fixture, 'Add card').click();
      expect(created[0]?.request.dependsOn).toEqual(['Schema']);
    });

    it('locks Waits for while the card runs', () => {
      const running = card('Ship', { column: 'running', dependsOn: ['schema'] });
      const fixture = render(running, [running, card('schema', { title: 'Schema' })]);
      expect(button(fixture, 'Choose cards…').disabled).toBe(true);
      expect(remove(fixture, 'Schema').disabled).toBe(true);
    });
  });
});

it('prefills a unique work item on creation and allows overriding it or leaving it blank', () => {
  const fixture = render(newCardDraft('shop'), []);
  fixture.componentRef.setInput('mode', 'create');
  fixture.detectChanges();
  const url = 'https://dev.azure.com/org/project/_workitems/edit/41';
  const type = (selector: string, value: string) => {
    const field = root(fixture).querySelector<HTMLInputElement>(selector);
    if (!field) throw new Error('Missing input ' + selector);
    field.value = value;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  type('form.edit input', 'Feature');
  type('form.edit textarea', url);
  const selector = 'input[type=url]';
  expect(root(fixture).querySelector<HTMLInputElement>(selector)?.value).toBe(url);
  expect(root(fixture).querySelector('a')?.getAttribute('href')).toBe(url);
  type(selector, 'javascript:alert(1)');
  expect(button(fixture, 'Add card').disabled).toBe(true);
  type(selector, '');
  const created: CardCreate[] = [];
  fixture.componentInstance.created.subscribe((entry) => created.push(entry));
  button(fixture, 'Add card').click();
  expect(created[0]?.request.workItemUrl).toBeNull();
});

it('lets the owner choose the type and direct parent when a decision is needed', () => {
  const item = card('Checkout', { workItemReview: 'Which parent?' });
  const fixture = render(item, [item]);
  fixture.componentRef.setInput('board', {
    ...board([item]),
    azureProjectUrl: 'https://dev.azure.com/org/proj',
  });
  fixture.detectChanges();
  const saved = vi.fn();
  fixture.componentInstance.saved.subscribe(saved);
  expect(root(fixture).textContent).toContain('Which parent?');
  const select = root(fixture).querySelector<HTMLSelectElement>(
    'select[aria-label="Work item type"]',
  );
  const parent = root(fixture).querySelector<HTMLInputElement>('input[aria-label="Parent ID"]');
  if (!select || !parent) throw new Error('Missing work item choice');
  select.value = 'User Story';
  select.dispatchEvent(new Event('change'));
  parent.value = '2';
  parent.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  button(fixture, 'Save').click();
  expect(saved).toHaveBeenCalledWith(
    expect.objectContaining({
      patch: expect.objectContaining({ workItemChoice: { type: 'User Story', parent: 2 } }),
    }),
  );
});

it('explains why Azure DevOps has not moved a Done card to QA', () => {
  const item = card('Checkout', {
    workItemUrl: 'https://dev.azure.com/org/project/_workitems/edit/42',
    column: 'done',
    workItemSync: 'merge',
  });
  const fixture = render(item, [item]);
  expect(root(fixture).textContent).toContain('all linked pull requests have merged');
  fixture.componentRef.setInput('card', { ...item, workItemSync: 'retry' });
  fixture.detectChanges();
  expect(root(fixture).textContent).toContain('retry in five minutes');
});
