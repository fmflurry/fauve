import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { CdkDrag, CdkDropList } from '@angular/cdk/drag-drop';
import { doctorGolemId, type BoardSummary, type Bot, type BotLayout } from '@fauve/shared';
import { ContextMenu, type ContextMenuItem } from '@/context-menu/context-menu';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { GolemFocusFacade } from '@/modules/bots/application/facades/golem-focus.facade';
import { TagsFacade } from '@/modules/bots/application/facades/tags.facade';
import { ProjectFocusState, focusOnScope } from '@/modules/bots/core/rules/project-focus';
import type { BotUpdate } from '@/modules/bots/core/ports/update-bot.port';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { BotList } from './bot-list.component';

const nimbus: Bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
  pinned: false,
  group: null,
  description: null,
  appearance: null,
  agent: null,
  model: null,
  effort: null,
  notificationLevel: 'full',
  notificationGuidance: null,
  providerFallback: null,
  providerFallbacks: null,
  orchestration: null,
  contextCompactAt: null,
  contextAutoCompact: true,
  capabilities: ['bots'],
  lastMessage: 'Hello',
  unread: false,
  lastMessageAt: null,
  position: 0,
};
const cirrus: Bot = {
  ...nimbus,
  id: '7f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Cirrus',
  position: 1,
};
const stratus: Bot = {
  ...nimbus,
  id: '8f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Stratus',
  group: 'Work',
};

describe('BotList', () => {
  let bots: ReturnType<typeof signal<Bot[]>>;
  let patches: BotUpdate[];
  let sections: ReturnType<typeof signal<string[]>>;
  let layouts: BotLayout[];
  let menu: ContextMenuItem[];
  let asked: string[];
  let projects: ReturnType<typeof signal<BoardSummary[] | null>>;
  let projectReads: number;
  let selected: ReturnType<typeof signal<string | null>>;

  beforeEach(() => {
    projects = signal<BoardSummary[] | null>(null);
    selected = signal<string | null>(null);
    projectReads = 0;
    bots = signal<Bot[]>([nimbus]);
    patches = [];
    sections = signal<string[]>([]);
    layouts = [];
    menu = [];
    asked = [];
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        GolemFocusFacade,
        {
          provide: TagsFacade,
          useValue: {
            projects,
            boards: computed(() => projects() ?? []),
            ensure: () => {
              projectReads += 1;
            },
          },
        },
        {
          provide: BotsFacade,
          useValue: {
            bots,
            selectedBotId: selected,
            activityFor: () => 'search',
            busyIds: signal(new Set<string>()),
            approvalIds: signal(new Set<string>()),
            offline: signal(false),
            queuedBotIds: signal(new Set<string>()),
            selectBot: () => undefined,
            openBot: () => undefined,
            updateBot: (_id: string, patch: BotUpdate) => {
              patches = [...patches, patch];
            },
            sections,
            saveLayout: (layout: BotLayout) => {
              layouts = [...layouts, layout];
            },
            askDelete: (bot: Bot) => {
              asked = [...asked, bot.name];
            },
          },
        },
        {
          provide: ContextMenu,
          useValue: {
            offer: (_event: MouseEvent, items: ContextMenuItem[]) => {
              menu = items;
            },
          },
        },
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  function render() {
    const fixture = TestBed.createComponent(BotList);
    fixture.componentRef.setInput('query', '');
    fixture.detectChanges();
    return fixture;
  }

  function rowTimeText(fixture: ReturnType<typeof render>): string | undefined {
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    return root.querySelector('.time')?.textContent?.trim();
  }

  it('closes the sidebar after a pick on a phone, and keeps it open on a wide screen', () => {
    const sidebar = TestBed.inject(SidebarState);
    sidebar.phone.set(false);
    sidebar.setOpen(true);
    const list = render().componentInstance;
    list.selectBot(nimbus.id);
    expect(sidebar.open()).toBe(true);
    sidebar.phone.set(true);
    list.selectBot(nimbus.id);
    expect(sidebar.open()).toBe(false);
  });

  it('tags only Docteur Golem as built in', () => {
    bots.set([nimbus, { ...nimbus, id: doctorGolemId, name: 'Docteur Golem' }]);
    const tags = Array.from(
      (render().nativeElement as HTMLElement).querySelectorAll('.row .tag'),
      (tag) => tag.textContent?.trim(),
    );
    expect(tags).toEqual(['Built-in']);
  });

  it('shows a working bot as busy, by look and by name, whether or not it is open', () => {
    bots.set([nimbus, cirrus]);
    const fixture = render();
    (TestBed.inject(BotsFacade).busyIds as ReturnType<typeof signal<Set<string>>>).set(
      new Set([cirrus.id]),
    );
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const avatar = (id: string) => root.querySelector(`fauve-bot-avatar[data-bot-id="${id}"]`);
    expect(avatar(cirrus.id)?.classList.contains('busy')).toBe(true);
    expect(avatar(cirrus.id)?.getAttribute('data-pose')).toBe('dot');
    expect(root.querySelector('.preview.activity')?.textContent?.trim()).toBe('Searching');
    expect(avatar(nimbus.id)?.classList.contains('busy')).toBe(false);
    const labels = Array.from(root.querySelectorAll('.row'), (row) =>
      row.getAttribute('aria-label'),
    );
    expect(labels).toEqual(['Nimbus', 'Cirrus, working']);
    (TestBed.inject(BotsFacade).approvalIds as ReturnType<typeof signal<Set<string>>>).set(
      new Set([cirrus.id]),
    );
    fixture.detectChanges();
    expect(avatar(cirrus.id)?.getAttribute('data-pose')).toBe('attention');
    expect(root.querySelector('.preview.attention')?.textContent?.trim()).toBe(
      'Waiting for approval',
    );
    expect(root.querySelectorAll('.row')[1]?.getAttribute('aria-label')).toBe(
      'Cirrus, waiting for approval',
    );
  });

  it('saves a blank description as no description', () => {
    const list = render().componentInstance;
    list.startDescription(nimbus);
    list.descriptionDraft.set('   ');
    list.saveDescription(new Event('submit'));
    expect(patches).toContainEqual({ description: null });
    expect(list.describingId()).toBeNull();
  });

  function headings(fixture: ReturnType<typeof render>): string[] {
    fixture.detectChanges();
    return Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('section.group'),
      (section) =>
        `${section.getAttribute('aria-label')}: ${section.querySelectorAll('li.cdk-drag').length}`,
    );
  }

  function startDrag(fixture: ReturnType<typeof render>, bot: Bot): () => void {
    const row = fixture.debugElement
      .queryAll(By.directive(CdkDrag))
      .map((element) => element.injector.get(CdkDrag))
      .find((drag) => drag.data === bot.id)!;
    row.started.emit({ source: row, event: new MouseEvent('mousedown') });
    return () =>
      row.ended.emit({
        source: row,
        distance: { x: 0, y: 0 },
        dropPoint: { x: 0, y: 0 },
        event: new MouseEvent('mouseup'),
      });
  }

  it('shows a pinned bot under a Pinned heading, out of its section', () => {
    bots.set([{ ...nimbus, pinned: true }, cirrus]);
    const fixture = render();
    expect(headings(fixture)).toEqual(['Pinned golems: 1', 'Golems: 1']);
    const pinned = (fixture.nativeElement as HTMLElement).querySelector('section.pinned');
    expect(pinned?.querySelector('h2')?.textContent?.trim()).toBe('Pinned');
    expect(pinned?.querySelector('.row')?.getAttribute('aria-label')).toBe('Nimbus');
  });

  it('waits for a finger to hold before a row is dragged', () => {
    bots.set([nimbus, cirrus]);
    const rows = (render().nativeElement as HTMLElement).querySelectorAll('li.cdk-drag');
    expect(rows.length).toBe(2);
    expect([...rows].every((row) => row.classList.contains('long-press-drag'))).toBe(true);
  });

  it("pins to the end of Pinned and unpins back to the bot's section", () => {
    bots.set([{ ...cirrus, pinned: true }, nimbus, stratus]);
    sections.set(['Work']);
    const list = render().componentInstance;
    list.pin(nimbus);
    expect(layouts.at(-1)?.pinned).toEqual([cirrus.id, nimbus.id]);
    list.pin({ ...stratus, pinned: true });
    expect(layouts.at(-1)?.sections).toEqual([{ name: 'Work', botIds: [stratus.id] }]);
    expect(list.announcement()).toBe('Unpinned Stratus');
  });

  it('keeps the target section under the pointer when the drag placeholder replaces a row', () => {
    const fixture = render();
    const host = fixture.nativeElement as HTMLElement;
    const panel = document.createElement('aside');
    host.replaceWith(panel);
    panel.append(host);
    try {
      panel.scrollTop = 48;
      host.querySelector('li.cdk-drag')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      panel.scrollTop = 0;
      startDrag(fixture, nimbus);
      expect(panel.scrollTop).toBe(48);
    } finally {
      panel.replaceWith(host);
    }
  });

  it('keeps the lists still while a golem is dragged, and shows what changed after the drop', () => {
    bots.set([nimbus, cirrus]);
    sections.set(['Work']);
    const fixture = render();
    const endDrag = startDrag(fixture, nimbus);
    bots.set([nimbus, cirrus, stratus]);
    sections.set(['Crew', 'Work']);
    expect(headings(fixture)).toEqual(['Pinned golems: 0', 'Golems: 2', 'Work: 0']);
    endDrag();
    expect(headings(fixture)).toEqual(['Pinned golems: 0', 'Golems: 2', 'Crew: 0', 'Work: 1']);
  });

  it('folds the section of a dragged golem after the drop, so the drag can end', () => {
    bots.set([nimbus, stratus]);
    sections.set(['Work']);
    const fixture = render();
    const endDrag = startDrag(fixture, stratus);
    fixture.componentInstance.toggleSection('Work');
    expect(headings(fixture)).toEqual(['Pinned golems: 0', 'Golems: 1', 'Work: 1']);
    endDrag();
    expect(headings(fixture)).toEqual(['Pinned golems: 0', 'Golems: 1', 'Work: 0']);
  });

  it('drops a golem between the rows it was dropped between, though one above was pinned since', () => {
    const above = { ...stratus, group: null, position: 2 };
    const below = { ...above, id: '9f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', position: 3 };
    bots.set([nimbus, cirrus, above, below]);
    const fixture = render();
    fixture.detectChanges();
    const golems = fixture.debugElement
      .queryAll(By.directive(CdkDropList))
      .map((element) => element.injector.get(CdkDropList))
      .find((list) => list.data === 'ungrouped')!;
    const endDrag = startDrag(fixture, nimbus);
    bots.set([nimbus, { ...cirrus, pinned: true }, above, below]);
    fixture.detectChanges();
    endDrag();
    golems.dropped.emit({
      item: { data: nimbus.id },
      previousContainer: golems,
      container: golems,
      previousIndex: 0,
      currentIndex: 2,
    } as never);
    expect(layouts.at(-1)?.ungrouped).toEqual([above.id, nimbus.id, below.id]);
  });

  it('saves a drop into another section at the dropped index', () => {
    bots.set([nimbus, cirrus, stratus]);
    sections.set(['Work']);
    const list = render().componentInstance;
    const work = { data: 'section:Work' };
    list.dropped(
      {
        item: { data: nimbus.id },
        previousContainer: { data: 'ungrouped' },
        container: work,
        previousIndex: 0,
        currentIndex: 0,
      } as never,
      [stratus],
    );
    expect(layouts.at(-1)).toEqual({
      pinned: [],
      ungrouped: [cirrus.id],
      sections: [{ name: 'Work', botIds: [nimbus.id, stratus.id] }],
    });
    expect(list.announcement()).toBe('Moved Nimbus to Work');
  });

  it('leaves a golem where it is when the section it is dropped on is gone', () => {
    bots.set([nimbus, cirrus]);
    sections.set(['Crew']);
    const list = render().componentInstance;
    list.dropped(
      {
        item: { data: nimbus.id },
        previousContainer: { data: 'ungrouped' },
        container: { data: 'section:Work' },
        previousIndex: 0,
        currentIndex: 0,
      } as never,
      [],
    );
    expect(layouts).toEqual([]);
    expect(list.announcement()).toBe('Work no longer exists; Nimbus did not move');
  });

  it('offers keyboard moves in the row menu', () => {
    bots.set([nimbus, cirrus, stratus]);
    sections.set(['Work']);
    const list = render().componentInstance;
    list.botMenu(new MouseEvent('contextmenu'), nimbus);
    expect(menu.map((item) => item.label)).toEqual([
      'Open',
      'Pin',
      'Move down',
      'Move to Work',
      'Set description',
      'Delete golem…',
    ]);
    void menu.find((item) => item.label === 'Move down')?.run();
    expect(layouts.at(-1)?.ungrouped).toEqual([cirrus.id, nimbus.id]);
    void menu.find((item) => item.label === 'Delete golem…')?.run();
    expect(asked).toEqual(['Nimbus']);
    list.botMenu(new MouseEvent('contextmenu'), { ...nimbus, id: doctorGolemId });
    expect(menu.map((item) => item.label)).not.toContain('Delete golem…');
  });

  it('creates a section, refuses a duplicate name, and folds a section', () => {
    bots.set([nimbus, stratus]);
    sections.set(['Work']);
    const fixture = render();
    const list = fixture.componentInstance;
    list.startNewSection();
    list.sectionDraft.set('work');
    list.saveSection(new Event('submit'));
    expect(list.sectionError()).toBe('A section named work already exists.');
    list.sectionDraft.set('Later');
    list.saveSection(new Event('submit'));
    expect(layouts.at(-1)?.sections.map((section) => section.name)).toEqual(['Work', 'Later']);
    list.toggleSection('Work');
    expect(headings(fixture)).toEqual(['Pinned golems: 0', 'Golems: 1', 'Work: 0']);
  });

  it('deletes a section and moves its bots to Bots', () => {
    bots.set([nimbus, stratus]);
    sections.set(['Work']);
    const list = render().componentInstance;
    list.removeSection('Work');
    expect(layouts.at(-1)).toEqual({
      pinned: [],
      ungrouped: [nimbus.id, stratus.id],
      sections: [],
    });
  });

  it('re-renders the row time on each minute tick, and switches to the date after midnight', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 4, 23, 59, 30));
    bots.set([{ ...nimbus, lastMessageAt: new Date(2026, 10, 4, 23, 50).toISOString() }]);
    const fixture = render();
    expect(rowTimeText(fixture)).toBe('23:50');

    vi.advanceTimersByTime(30_000);
    expect(rowTimeText(fixture)).toBe('23:50');

    vi.advanceTimersByTime(29_999);
    expect(rowTimeText(fixture)).toBe('23:50');

    vi.advanceTimersByTime(1);
    expect(rowTimeText(fixture)).toBe('4 Nov');

    bots.set([{ ...nimbus, lastMessageAt: new Date(2026, 10, 5, 0, 0, 10).toISOString() }]);
    expect(rowTimeText(fixture)).toBe('00:00');
  });

  it('stops the row clock when the list is destroyed', () => {
    vi.useFakeTimers();
    const fixture = render();
    const running = vi.getTimerCount();
    fixture.destroy();
    expect(vi.getTimerCount()).toBe(running - 1);
  });

  describe('under a project focus (ADR 0202)', () => {
    const project = (id: string, scope: 'personal' | 'work', golemIds: string[]) =>
      ({ id, name: id, scope, golemIds }) as unknown as BoardSummary;

    function headings(fixture: ReturnType<typeof render>): string[] {
      fixture.detectChanges();
      return Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('.group'),
        (group) => group.getAttribute('aria-label') ?? '',
      );
    }

    function names(fixture: ReturnType<typeof render>, label: string): string[] {
      fixture.detectChanges();
      const group = (fixture.nativeElement as HTMLElement).querySelector(
        `.group[aria-label="${label}"]`,
      );
      return Array.from(group?.querySelectorAll('.row .name') ?? [], (name) =>
        (name.textContent ?? '').trim(),
      );
    }

    beforeEach(() => {
      bots.set([nimbus, cirrus, stratus]);
      sections.set(['Work']);
      projects.set([
        project('crm', 'work', [stratus.id]),
        project('shop', 'personal', [nimbus.id]),
      ]);
    });

    it('keeps the usual lists and reads no project with an empty focus', () => {
      const fixture = render();
      expect(headings(fixture)).toEqual(['Pinned golems', 'Golems', 'Work']);
      expect(names(fixture, 'Golems')).toEqual(['Nimbus', 'Cirrus']);
      expect(projectReads).toBe(0);
      expect(
        (fixture.nativeElement as HTMLElement).querySelector('fauve-project-focus'),
      ).not.toBeNull();
    });

    it('shows only the golems in focus, and the generalists apart', () => {
      TestBed.inject(ProjectFocusState).set(focusOnScope('work'));
      const fixture = render();
      expect(projectReads).toBeGreaterThan(0);
      expect(headings(fixture)).toEqual(['Work', 'Generalist golems']);
      expect(names(fixture, 'Work')).toEqual(['Stratus']);
      expect(names(fixture, 'Generalist golems')).toEqual(['Cirrus']);
      expect(fixture.componentInstance.dragOff()).toBe(true);
    });

    it('searches all projects in All golems without changing the saved focus', () => {
      const focus = TestBed.inject(ProjectFocusState);
      focus.set(focusOnScope('work'));
      const fixture = render();
      fixture.componentRef.setInput('golemsOnly', true);
      expect(names(fixture, 'Golems')).toEqual(['Nimbus', 'Cirrus', 'Stratus']);
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('.row-actions, .new-section, fauve-project-focus')).toBeNull();
      expect(fixture.componentInstance.dragOff()).toBe(true);
      fixture.componentRef.setInput('query', 'nim');
      expect(names(fixture, 'Golems')).toEqual(['Nimbus']);
      expect(focus.focus().scope).toBe('work');
      fixture.componentRef.setInput('query', 'missing');
      fixture.detectChanges();
      expect(root.textContent).toContain('No matching golems');
    });

    it('keeps the open chat golem even out of focus', () => {
      TestBed.inject(ProjectFocusState).set(focusOnScope('work'));
      selected.set(nimbus.id);
      expect(names(render(), 'Golems')).toEqual(['Nimbus']);
    });

    it('shows every golem while the projects are not read yet', () => {
      projects.set(null);
      TestBed.inject(ProjectFocusState).set(focusOnScope('work'));
      const fixture = render();
      expect(names(fixture, 'Golems')).toEqual(['Nimbus', 'Cirrus']);
      expect(headings(fixture)).not.toContain('Generalist golems');
    });

    it('follows the focus set from its picker', () => {
      const fixture = render();
      const work = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.quick button'),
      ).find((button) => button.textContent?.trim() === 'Work');
      work?.click();
      expect(TestBed.inject(ProjectFocusState).focus().scope).toBe('work');
      expect(names(fixture, 'Generalist golems')).toEqual(['Cirrus']);
    });
  });
});
