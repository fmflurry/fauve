import { TestBed } from '@angular/core/testing';
import { FakeHistory, settle } from '@/core/fake-history.testing';
import { historyHost } from '@/core/screen-history';
import {
  SidebarState,
  clampSidebarWidth,
  isSidebarShortcut,
  sidebarWidthDefault,
  panelOpenKey,
  phoneLayoutQuery,
  sidebarOpenKey,
  sidebarWidthKey,
  sidebarWidthMax,
  sidebarWidthMin,
} from '@/modules/bots/core/rules/sidebar-state';

describe('clampSidebarWidth', () => {
  it('keeps a width inside the drag limits', () => {
    expect(clampSidebarWidth(10)).toBe(sidebarWidthMin);
    expect(clampSidebarWidth(900)).toBe(sidebarWidthMax);
    expect(clampSidebarWidth(301.4)).toBe(301);
    expect(clampSidebarWidth(Number.NaN)).toBe(272);
  });
});

describe('isSidebarShortcut', () => {
  const key = (init: KeyboardEventInit, target?: EventTarget): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key: 'b', ...init });
    if (target !== undefined) {
      Object.defineProperty(event, 'target', { value: target });
    }
    return event;
  };

  it('takes Cmd+B and Ctrl+B, and nothing else', () => {
    expect(isSidebarShortcut(key({ ctrlKey: true }))).toBe(true);
    expect(isSidebarShortcut(key({ metaKey: true, key: 'B' }))).toBe(true);
    expect(isSidebarShortcut(key({}))).toBe(false);
    expect(isSidebarShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isSidebarShortcut(key({ ctrlKey: true, altKey: true }))).toBe(false);
    expect(isSidebarShortcut(key({ ctrlKey: true, key: 'k' }))).toBe(false);
  });

  it('leaves Cmd/Ctrl+B to a field being typed in', () => {
    expect(isSidebarShortcut(key({ ctrlKey: true }, document.createElement('input')))).toBe(false);
    expect(isSidebarShortcut(key({ ctrlKey: true }, document.createElement('textarea')))).toBe(
      false,
    );
    expect(isSidebarShortcut(key({ ctrlKey: true }, document.createElement('button')))).toBe(true);
  });
});

describe('SidebarState', () => {
  it('resets the width to its default and forgets the stored one', () => {
    localStorage.clear();
    TestBed.resetTestingModule();
    const state = TestBed.inject(SidebarState);
    state.setWidth(400);
    state.resetWidth();
    expect(state.width()).toBe(sidebarWidthDefault);
    expect(localStorage.getItem(sidebarWidthKey)).toBeNull();
  });

  it('persists the width and the closed state', () => {
    localStorage.clear();
    TestBed.resetTestingModule();
    const state = TestBed.inject(SidebarState);
    expect(state.width()).toBe(272);
    state.setWidth(1000);
    state.setOpen(false);
    expect(localStorage.getItem(sidebarWidthKey)).toBe(String(sidebarWidthMax));
    expect(localStorage.getItem(sidebarOpenKey)).toBe('closed');

    TestBed.resetTestingModule();
    const restored = TestBed.inject(SidebarState);
    expect(restored.width()).toBe(sidebarWidthMax);
    expect(restored.open()).toBe(false);
    restored.toggle();
    expect(restored.open()).toBe(true);
  });

  it('folds and unfolds a section, and remembers it on this device', () => {
    localStorage.clear();
    TestBed.resetTestingModule();
    const state = TestBed.inject(SidebarState);
    state.toggleSection('Work');
    expect(state.collapsed().has('Work')).toBe(true);
    TestBed.resetTestingModule();
    const restored = TestBed.inject(SidebarState);
    expect(restored.collapsed().has('Work')).toBe(true);
    restored.renameSection('Work', 'Office');
    expect([...restored.collapsed()]).toEqual(['Office']);
    restored.toggleSection('Office');
    expect(restored.collapsed().size).toBe(0);
    localStorage.setItem('fauve.collapsedSections', '{not json');
    TestBed.resetTestingModule();
    expect(TestBed.inject(SidebarState).collapsed().size).toBe(0);
  });

  it('keeps the bot panel closed until opened, then remembers it', () => {
    localStorage.clear();
    TestBed.resetTestingModule();
    const state = TestBed.inject(SidebarState);
    expect(state.panelOpen()).toBe(false);
    state.togglePanel();
    TestBed.resetTestingModule();
    expect(TestBed.inject(SidebarState).panelOpen()).toBe(true);
  });

  it('opens the bot panel on a skill, asked again even for the same skill', () => {
    localStorage.clear();
    TestBed.resetTestingModule();
    const state = TestBed.inject(SidebarState);
    state.openSkill('greet');
    const first = state.skillRequest();
    expect(state.panelOpen()).toBe(true);
    expect(state.panelTab()).toBe('skills');
    expect(first?.name).toBe('greet');
    state.openSkill('greet');
    expect(state.skillRequest()).not.toBe(first);
    TestBed.resetTestingModule();
    expect(TestBed.inject(SidebarState).panelOpen()).toBe(true);
    expect(TestBed.inject(SidebarState).panelTab()).toBe('skills');
  });

  it('opens a panel part chosen from the top bar, and remembers the tab', () => {
    localStorage.clear();
    TestBed.resetTestingModule();
    const state = TestBed.inject(SidebarState);
    expect(state.panelTab()).toBe('golem');
    state.openPanel('routines');
    expect(state.panelOpen()).toBe(true);
    expect(state.panelTab()).toBe('routines');
    expect(localStorage.getItem('fauve.panelTab')).toBe('routines');

    TestBed.resetTestingModule();
    expect(TestBed.inject(SidebarState).panelTab()).toBe('routines');
    localStorage.setItem('fauve.panelTab', 'secrets');
    TestBed.resetTestingModule();
    expect(TestBed.inject(SidebarState).panelTab()).toBe('golem');
  });

  it('keeps each opened part as a tab, and closing the one in view shows its left neighbour', () => {
    localStorage.clear();
    TestBed.resetTestingModule();
    const state = TestBed.inject(SidebarState);
    state.setPanelTab('memory');
    state.setPanelTab('routines');
    state.setPanelTab('golem');
    state.setPanelTab('memory');
    expect(state.openTabs()).toEqual(['memory', 'routines']);

    TestBed.resetTestingModule();
    const reloaded = TestBed.inject(SidebarState);
    expect(reloaded.openTabs()).toEqual(['memory', 'routines']);
    reloaded.closeTab('memory');
    expect(reloaded.panelTab()).toBe('golem');
    expect(reloaded.openTabs()).toEqual(['routines']);
    reloaded.setPanelTab('memory');
    reloaded.setPanelTab('routines');
    reloaded.closeTab('memory');
    expect(reloaded.panelTab()).toBe('routines');
    reloaded.setPanelTab('memory');
    reloaded.closeTab('memory');
    expect(reloaded.panelTab()).toBe('routines');
    reloaded.closeTab('routines');
    expect(reloaded.panelTab()).toBe('golem');
    expect(reloaded.openTabs()).toEqual([]);
  });

  it('opens a part stored before tabs were kept as its own tab', () => {
    localStorage.clear();
    localStorage.setItem('fauve.panelTab', 'memory');
    TestBed.resetTestingModule();
    expect(TestBed.inject(SidebarState).openTabs()).toEqual(['memory']);
  });

  describe('on a phone', () => {
    afterEach(() => vi.unstubAllGlobals());

    function phoneState(history = new FakeHistory()): SidebarState {
      vi.stubGlobal(
        'matchMedia',
        vi.fn((query: string) => ({
          matches: query === phoneLayoutQuery,
          addEventListener: () => undefined,
        })),
      );
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [{ provide: historyHost, useValue: history }] });
      return TestBed.inject(SidebarState);
    }

    it('goes back from the panel to the chat, then to the golem list, then out of the app', async () => {
      localStorage.clear();
      const history = new FakeHistory();
      const state = phoneState(history);
      state.showChat();
      state.openPanel('memory');
      expect(history.entries).toHaveLength(3);

      await history.back();
      expect(state.panelOpen()).toBe(false);
      expect(state.open()).toBe(false);
      await history.back();
      expect(state.open()).toBe(true);
      expect(history.index).toBe(0);
    });

    it("takes the chat's entry back when its own Back button shows the list", async () => {
      localStorage.clear();
      const history = new FakeHistory();
      const state = phoneState(history);
      state.showChat();
      state.togglePanel();
      state.togglePanel();
      state.setOpen(true);
      await settle();
      expect(history.index).toBe(0);
      state.showChat();
      expect(history.index).toBe(1);
      await history.back();
      expect(state.open()).toBe(true);
    });

    it('starts on the golem list with the panel shut, whatever this browser stored', () => {
      localStorage.clear();
      localStorage.setItem(sidebarOpenKey, 'closed');
      localStorage.setItem(panelOpenKey, 'open');
      const state = phoneState();
      expect(state.phone()).toBe(true);
      expect(state.open()).toBe(true);
      expect(state.panelOpen()).toBe(false);
    });

    it('leaves the list for a picked golem without storing it, so the next launch is home again', () => {
      localStorage.clear();
      const state = phoneState();
      state.showChat();
      expect(state.open()).toBe(false);
      state.togglePanel();
      expect(state.panelOpen()).toBe(true);
      expect(localStorage.getItem(sidebarOpenKey)).toBeNull();
      expect(localStorage.getItem(panelOpenKey)).toBeNull();
    });

    it('follows the window across the phone width', () => {
      localStorage.clear();
      let changed: ((event: { matches: boolean }) => void) | undefined;
      vi.stubGlobal(
        'matchMedia',
        vi.fn(() => ({
          matches: false,
          addEventListener: (_: string, handler: (event: { matches: boolean }) => void) =>
            (changed = handler),
        })),
      );
      TestBed.resetTestingModule();
      const state = TestBed.inject(SidebarState);
      expect(state.phone()).toBe(false);
      state.showChat();
      expect(state.open()).toBe(true);
      changed?.({ matches: true });
      expect(state.phone()).toBe(true);
    });
  });
});
