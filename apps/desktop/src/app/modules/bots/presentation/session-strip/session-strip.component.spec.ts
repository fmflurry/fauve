import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { GolemSession, RouteTarget } from '@fauve/shared';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { RouteChoiceCard } from '@/modules/bots/presentation/route-choice/route-choice.component';
import { SessionStrip } from '@/modules/bots/presentation/session-strip/session-strip.component';

const session = (
  id: string,
  title: string,
  state: GolemSession['state'],
  over: Partial<GolemSession> = {},
): GolemSession => ({
  id,
  botId: 'bot-a',
  title,
  intent: 'make CI green',
  progress: 'npm ci fails on the lockfile',
  entities: [],
  openQuestion: null,
  state,
  done: false,
  createdAt: '2026-11-25T10:00:00.000Z',
  lastActivityAt: '2026-11-25T10:00:00.000Z',
  closedAt: state === 'closed' ? '2026-11-25T11:00:00.000Z' : null,
  digest: state === 'closed' ? 'CI is green\n- pnpm 10 fixed the lockfile' : null,
  notes: 0,
  ...over,
});

class FakeSessions {
  readonly open = signal<GolemSession[]>([]);
  readonly closed = signal<GolemSession[]>([]);
  readonly found = signal<GolemSession[] | null>(null);
  readonly target = signal<RouteTarget | null>(null);
  readonly filter = signal<string | null>(null);
  readonly filtered = computed<GolemSession | null>(() => {
    const id = this.filter();
    return id === null ? null : (this.byId().get(id) ?? null);
  });
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  readonly openedBots = signal<ReadonlySet<string>>(new Set());
  readonly bot = signal('bot-a');
  readonly expanded = computed(() => this.openedBots().has(this.bot()));
  readonly byId = (): Map<string, GolemSession> =>
    new Map([...this.open(), ...this.closed()].map((row) => [row.id, row]));
  readonly calls: unknown[][] = [];

  toggleExpanded(): void {
    const bot = this.bot();
    this.openedBots.update((open) =>
      open.has(bot) ? new Set([...open].filter((id) => id !== bot)) : new Set([...open, bot]),
    );
  }

  setTarget(to: RouteTarget | null): void {
    this.target.set(to);
  }

  toggleFilter(id: string): void {
    this.filter.update((current) => (current === id ? null : id));
  }

  clearFilter(): void {
    this.filter.set(null);
  }

  rename(id: string, title: string): void {
    this.calls.push(['rename', id, title]);
  }

  close(id: string): void {
    this.calls.push(['close', id]);
  }

  reopen(id: string): void {
    this.calls.push(['reopen', id]);
  }

  forget(id: string): void {
    this.calls.push(['forget', id]);
  }

  search(query: string): void {
    this.calls.push(['search', query]);
  }
}

describe('SessionStrip', () => {
  let sessions: FakeSessions;

  function render(expanded = true): { root: HTMLElement; refresh: () => void } {
    if (expanded) {
      sessions.openedBots.set(new Set([sessions.bot()]));
    }
    const fixture = TestBed.createComponent(SessionStrip);
    fixture.detectChanges();
    return { root: fixture.nativeElement as HTMLElement, refresh: () => fixture.detectChanges() };
  }

  const chips = (root: HTMLElement): HTMLButtonElement[] => [
    ...root.querySelectorAll<HTMLButtonElement>('.strip .chip'),
  ];
  const button = (root: HTMLElement, label: string): HTMLButtonElement | undefined =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.textContent?.trim() === label,
    );

  beforeEach(() => {
    sessions = new FakeSessions();
    TestBed.configureTestingModule({
      providers: [{ provide: SessionsFacade, useValue: sessions }],
    });
  });

  const toggle = (root: HTMLElement): HTMLButtonElement | null =>
    root.querySelector<HTMLButtonElement>('button.strip-toggle');
  const summary = (root: HTMLElement): string =>
    root.querySelector('.strip-summary')?.textContent?.trim() ?? '';

  it('is folded to one line with the target and the open sessions, and no chip', () => {
    sessions.open.set([
      session('s1', 'Fix CI on #229', 'running'),
      session('s2', 'Board dropdowns', 'waiting'),
    ]);
    const { root, refresh } = render(false);
    expect(summary(root)).toBe('Auto · 2 sessions');
    expect(toggle(root)?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Next message to: Auto · 2 sessions',
    );
    expect(toggle(root)?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle(root)?.getAttribute('aria-controls')).toBe('session-strip-content');
    expect(root.querySelector('#session-strip-content')?.hasAttribute('hidden')).toBe(true);
    expect(chips(root)).toEqual([]);
    expect(root.querySelector('.strip')).toBeNull();

    sessions.setTarget('s2');
    refresh();
    expect(summary(root)).toBe('Session: Board dropdowns');
    sessions.setTarget('new');
    refresh();
    expect(summary(root)).toBe('New session');
    sessions.setTarget(null);
    sessions.open.set([session('s1', 'Fix CI on #229', 'running')]);
    refresh();
    expect(summary(root)).toBe('Auto · 1 session');
    sessions.open.set([]);
    sessions.closed.set([session('s9', 'Old lockfile fix', 'closed')]);
    refresh();
    expect(summary(root)).toBe('Auto · 0 sessions');
  });

  it('opens and folds on a press of its line, which a keyboard reaches as a button', () => {
    sessions.open.set([session('s1', 'Fix CI on #229', 'idle')]);
    const { root, refresh } = render(false);
    const line = toggle(root);
    expect(line?.type).toBe('button');
    line?.focus();
    expect(document.activeElement).toBe(line);
    line?.click();
    refresh();
    expect(line?.getAttribute('aria-expanded')).toBe('true');
    const content = root.querySelector('#session-strip-content');
    expect(content?.hasAttribute('hidden')).toBe(false);
    expect(content?.querySelector('.strip')?.getAttribute('role')).toBe('group');
    expect(chips(root).map((chip) => chip.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Auto',
      'Fix CI on #229',
      '+ New',
      'History',
    ]);
    expect(summary(root)).toBe('Auto · 1 session');
    line?.click();
    refresh();
    expect(line?.getAttribute('aria-expanded')).toBe('false');
    expect(chips(root)).toEqual([]);
  });

  it('keeps each golem open or folded as the owner left it', () => {
    sessions.open.set([session('s1', 'Fix CI on #229', 'idle')]);
    const { root, refresh } = render(false);
    toggle(root)?.click();
    refresh();
    expect(toggle(root)?.getAttribute('aria-expanded')).toBe('true');
    sessions.bot.set('bot-b');
    refresh();
    expect(toggle(root)?.getAttribute('aria-expanded')).toBe('false');
    expect(chips(root)).toEqual([]);
    sessions.bot.set('bot-a');
    refresh();
    expect(toggle(root)?.getAttribute('aria-expanded')).toBe('true');
    expect(chips(root).length).toBeGreaterThan(0);
  });

  it('still says the chat is narrowed while the strip is folded', () => {
    sessions.open.set([session('s1', 'Fix CI on #229', 'idle')]);
    sessions.toggleFilter('s1');
    const { root, refresh } = render(false);
    expect(root.querySelector('.filter-note')?.textContent).toContain(
      'Showing only Fix CI on #229',
    );
    root.querySelector<HTMLButtonElement>('.filter-note button')?.click();
    refresh();
    expect(sessions.filter()).toBeNull();
    expect(root.querySelector('.filter-note')).toBeNull();
  });

  it('shows nothing for a golem that has no session', () => {
    const { root } = render();
    expect(root.querySelector('.strip')).toBeNull();
  });

  it('offers Auto, each open session with its state in words, New, and History', () => {
    sessions.open.set([
      session('s1', 'Fix CI on #229', 'running'),
      session('s2', 'Board dropdowns', 'waiting'),
      session('s3', 'Weekly report', 'idle', { done: true }),
    ]);
    const { root } = render();
    expect(root.querySelector('.strip')?.getAttribute('role')).toBe('group');
    expect(
      chips(root).map(
        (chip) => chip.getAttribute('aria-label') ?? chip.textContent?.replace(/\s+/g, ' ').trim(),
      ),
    ).toEqual([
      'Auto',
      'Fix CI on #229, working',
      'Board dropdowns, waiting for you',
      'Weekly report, done',
      '+ New',
      'History',
    ]);
    expect(chips(root).map((chip) => chip.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
      null,
    ]);
  });

  it('aims the next message at a session or a new one, and back to Auto on a second press', () => {
    sessions.open.set([session('s1', 'Fix CI on #229', 'running')]);
    const { root, refresh } = render();
    chips(root)[1]?.click();
    refresh();
    expect(sessions.target()).toBe('s1');
    expect(chips(root)[1]?.getAttribute('aria-pressed')).toBe('true');
    expect(chips(root)[0]?.getAttribute('aria-pressed')).toBe('false');
    chips(root)[1]?.click();
    expect(sessions.target()).toBeNull();
    button(root, '+ New')?.click();
    expect(sessions.target()).toBe('new');
    button(root, 'Auto')?.click();
    expect(sessions.target()).toBeNull();
  });

  it("opens a session's details, narrows the chat to it, renames it, and closes it once it rests", () => {
    sessions.open.set([
      session('s1', 'Fix CI on #229', 'running', { openQuestion: 'Bump the lockfile?' }),
    ]);
    const { root, refresh } = render();
    const more = root.querySelector<HTMLButtonElement>('.chip-more');
    expect(more?.getAttribute('aria-label')).toBe('Details of Fix CI on #229');
    expect(more?.getAttribute('aria-expanded')).toBe('false');
    more?.click();
    refresh();
    expect(more?.getAttribute('aria-expanded')).toBe('true');
    expect(more?.getAttribute('aria-controls')).toBe('session-detail');
    const panel = root.querySelector('#session-detail');
    expect(panel?.textContent).toContain('make CI green');
    expect(panel?.textContent).toContain('npm ci fails on the lockfile');
    expect(panel?.textContent).toContain('Bump the lockfile?');
    expect(button(root, 'Close')?.disabled).toBe(true);
    expect(button(root, 'Close')?.getAttribute('aria-describedby')).toBe('session-close-hint');
    expect(root.querySelector('#session-close-hint')?.textContent).toBe('Stop its turn first');

    button(root, 'Show only this session')?.click();
    refresh();
    expect(sessions.filter()).toBe('s1');
    expect(root.querySelector('.filter-note')?.textContent).toContain(
      'Showing only Fix CI on #229',
    );
    expect(button(root, 'Show only this session')).toBeUndefined();

    button(root, 'Rename')?.click();
    refresh();
    const field = root.querySelector<HTMLInputElement>('#session-title');
    expect(field?.value).toBe('Fix CI on #229');
    TestBed.tick();
    expect(document.activeElement).toBe(field);
    if (field) {
      field.value = '  Fix the lockfile ';
      field.dispatchEvent(new Event('input'));
    }
    root.querySelector('form.rename')?.dispatchEvent(new Event('submit', { cancelable: true }));
    refresh();
    expect(sessions.calls).toEqual([['rename', 's1', 'Fix the lockfile']]);
    expect(root.querySelector('#session-title')).toBeNull();
    TestBed.tick();
    expect(document.activeElement).toBe(root.querySelector('.chip-more'));
    expect(root.querySelector('#session-close-hint')).not.toBeNull();

    sessions.open.set([session('s1', 'Fix CI on #229', 'idle')]);
    refresh();
    button(root, 'Close')?.click();
    refresh();
    expect(sessions.calls.at(-1)).toEqual(['close', 's1']);
    expect(root.querySelector('#session-detail')).toBeNull();
  });

  it('keeps an unchanged or empty name, and closes the panel of a session that went', () => {
    sessions.open.set([session('s1', 'Fix CI on #229', 'idle')]);
    const { root, refresh } = render();
    root.querySelector<HTMLButtonElement>('.chip-more')?.click();
    refresh();
    button(root, 'Rename')?.click();
    refresh();
    root
      .querySelector('#session-title')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    refresh();
    expect(root.querySelector('#session-title')).toBeNull();
    expect(sessions.calls).toEqual([]);
    button(root, 'Rename')?.click();
    refresh();
    root.querySelector('form.rename')?.dispatchEvent(new Event('submit', { cancelable: true }));
    refresh();
    expect(sessions.calls).toEqual([]);
    sessions.open.set([]);
    sessions.closed.set([session('s1', 'Fix CI on #229', 'closed')]);
    refresh();
    TestBed.tick();
    refresh();
    expect(root.querySelector('#session-detail')).toBeNull();
  });

  it('lists the closed sessions with what they left, searches them, reopens one, and deletes a record', () => {
    sessions.open.set([session('s1', 'Fix CI on #229', 'idle')]);
    sessions.closed.set([session('s9', 'Old lockfile fix', 'closed')]);
    const { root, refresh } = render();
    const history = button(root, 'History');
    history?.click();
    refresh();
    expect(history?.getAttribute('aria-expanded')).toBe('true');
    const panel = root.querySelector('#session-history');
    expect(panel?.querySelector('h3')?.textContent).toContain('Old lockfile fix');
    expect(panel?.querySelector('.digest')?.textContent).toBe(
      'CI is green\n- pnpm 10 fixed the lockfile',
    );
    const field = root.querySelector<HTMLInputElement>('#session-search');
    if (field) {
      field.value = 'lockfile';
      field.dispatchEvent(new Event('input'));
    }
    root.querySelector('form.search')?.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(sessions.calls.at(-1)).toEqual(['search', 'lockfile']);
    sessions.found.set([]);
    refresh();
    expect(panel?.querySelector('.empty')?.textContent?.trim()).toBe('No closed session matches.');
    sessions.found.set([session('s9', 'Old lockfile fix', 'closed')]);
    refresh();
    button(root, 'Reopen')?.click();
    expect(sessions.calls.at(-1)).toEqual(['reopen', 's9']);
    const forget = root.querySelector<HTMLButtonElement>('button.danger');
    expect(forget?.getAttribute('aria-label')).toBe('Delete the record of Old lockfile fix');
    forget?.click();
    expect(sessions.calls.at(-1)).toEqual(['forget', 's9']);
    button(root, 'Show its messages')?.click();
    expect(sessions.filter()).toBe('s9');
  });

  it('says when there is no closed session yet, and shows why a change was refused', () => {
    sessions.open.set([session('s1', 'Fix CI on #229', 'idle')]);
    sessions.error.set('A session that works cannot be closed; stop it first');
    const { root, refresh } = render();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('cannot be closed');
    button(root, 'History')?.click();
    refresh();
    expect(root.querySelector('.empty')?.textContent?.trim()).toBe('No closed session yet.');
  });
});

describe('RouteChoiceCard', () => {
  it('asks which session a message is for and emits the pick', () => {
    const fixture = TestBed.createComponent(RouteChoiceCard);
    fixture.componentRef.setInput('choice', {
      messageId: 'm1',
      choices: [
        { to: 's1', title: 'Fix CI on #229' },
        { to: 'new', title: 'New session' },
      ],
    });
    fixture.componentRef.setInput(
      'sessions',
      new Map([['s1', session('s1', 'Fix CI on #229', 'closed')]]),
    );
    fixture.componentRef.setInput('excerpt', 'use pnpm');
    const picked: (RouteTarget | null)[] = [];
    fixture.componentInstance.picked.subscribe((to) => picked.push(to));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.getAttribute('role')).toBe('group');
    expect(root.getAttribute('aria-labelledby')).toBe('route-m1');
    expect(root.querySelector('header strong')?.id).toBe('route-m1');
    expect(root.querySelector('.excerpt')?.textContent).toBe('“use pnpm”');
    expect(root.querySelector('.detail')?.textContent).toBe('npm ci fails on the lockfile');
    expect(root.querySelector('.state')?.textContent).toBe('closed');
    const options = [...root.querySelectorAll('button')];
    expect(options.some((option) => option.hasAttribute('aria-describedby'))).toBe(false);
    options[1]?.click();
    expect(picked).toEqual(['new']);
    options[2]?.click();
    expect(picked).toEqual(['new', null]);
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(options.every((option) => option.disabled)).toBe(true);
  });
});
