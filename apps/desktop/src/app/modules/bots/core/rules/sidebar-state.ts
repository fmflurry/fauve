import { shortcutFrom } from '@/core/shortcut-rules';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { ScreenHistory, type ScreenEntry } from '@/core/screen-history';
import { isPanelTab, type PanelTab } from '@/modules/bots/core/rules/panel-tabs';

export const sidebarWidthMin = 220;
export const sidebarWidthMax = 480;
export const sidebarWidthDefault = 272;
export const boardChatMin = 272;
const boardChatDefault = 368;
const boardChatKey = 'fauve.boardChatWidth';
export const sidebarWidthKey = 'fauve.sidebarWidth';
export const sidebarOpenKey = 'fauve.sidebarOpen';
export const panelWidthMin = 280;
const panelWidthDefault = 320;
const panelWidthKey = 'fauve.panelWidth';
export const panelOpenKey = 'fauve.panelOpen';
export const panelTabKey = 'fauve.panelTab';
export const openTabsKey = 'fauve.panelOpenTabs';
export const collapsedSectionsKey = 'fauve.collapsedSections';
export const phoneLayoutQuery = '(max-width: 700px)';

export function clampSidebarWidth(value: number): number {
  if (!Number.isFinite(value)) {
    return sidebarWidthDefault;
  }
  return Math.min(sidebarWidthMax, Math.max(sidebarWidthMin, Math.round(value)));
}

export function isSidebarShortcut(
  event: KeyboardEvent,
  matches = ['Ctrl+B', 'Super+B'].includes(shortcutFrom(event) ?? ''),
): boolean {
  if (!matches) return false;
  const target = event.target;
  return !(
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function phoneMedia(): MediaQueryList | undefined {
  return typeof window.matchMedia === 'function' ? window.matchMedia(phoneLayoutQuery) : undefined;
}

@Injectable({ providedIn: 'root' })
export class SidebarState {
  private readonly media = phoneMedia();
  private readonly screens = inject(ScreenHistory);
  private chatScreen: ScreenEntry | null = null;
  private panelScreen: ScreenEntry | null = null;
  readonly phone = signal(this.media?.matches ?? false);
  readonly open = signal(this.phone() || readOpen());
  readonly width = signal(readWidth());
  readonly boardChatWidth = signal(readBoardChatWidth());
  readonly viewportWidth = signal(window.innerWidth);
  readonly panelWidth = signal(readPanelWidth());
  readonly panelOpen = signal(!this.phone() && localStorage.getItem(panelOpenKey) === 'open');
  readonly panelTab = signal<PanelTab>(readPanelTab());
  readonly openTabs = signal<readonly PanelTab[]>(readOpenTabs(this.panelTab()));
  readonly collapsed = signal<ReadonlySet<string>>(readCollapsed());

  setWidth(value: number): void {
    const next = clampSidebarWidth(value);
    this.width.set(next);
    localStorage.setItem(sidebarWidthKey, String(next));
  }

  resetWidth(): void {
    this.width.set(sidebarWidthDefault);
    localStorage.removeItem(sidebarWidthKey);
  }

  setBoardChatWidth(value: number | null): void {
    const next = value === null ? boardChatDefault : Math.max(boardChatMin, Math.round(value));
    this.boardChatWidth.set(next);
    if (value === null) localStorage.removeItem(boardChatKey);
    else localStorage.setItem(boardChatKey, String(next));
  }

  setPanelWidth(value: number): void {
    const next = Math.max(panelWidthMin, Math.round(value));
    this.panelWidth.set(next);
    localStorage.setItem(panelWidthKey, String(next));
  }

  resetPanelWidth(): void {
    this.panelWidth.set(panelWidthDefault);
    localStorage.removeItem(panelWidthKey);
  }

  constructor() {
    const resize = (): void => this.viewportWidth.set(window.innerWidth);
    window.addEventListener('resize', resize);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('resize', resize));
    this.media?.addEventListener?.('change', (event) => this.phone.set(event.matches));
  }

  setOpen(open: boolean): void {
    this.open.set(open);
    if (!this.phone()) {
      localStorage.setItem(sidebarOpenKey, open ? 'open' : 'closed');
      return;
    }
    if (open) {
      this.chatScreen?.close();
      this.chatScreen = null;
    } else {
      this.chatScreen ??= this.screens.open(() => {
        this.chatScreen = null;
        this.setOpen(true);
      });
    }
  }

  showChat(): void {
    if (this.phone()) {
      this.setOpen(false);
    }
  }

  toggle(): void {
    this.setOpen(!this.open());
  }

  toggleSection(name: string): void {
    const next = new Set(this.collapsed());
    if (!next.delete(name)) {
      next.add(name);
    }
    this.collapsed.set(next);
    localStorage.setItem(collapsedSectionsKey, JSON.stringify([...next]));
  }

  renameSection(from: string, to: string): void {
    if (!this.collapsed().has(from)) {
      return;
    }
    const next = new Set(this.collapsed());
    next.delete(from);
    next.add(to);
    this.collapsed.set(next);
    localStorage.setItem(collapsedSectionsKey, JSON.stringify([...next]));
  }

  togglePanel(): void {
    this.setPanelOpen(!this.panelOpen());
  }

  openPanel(tab: PanelTab): void {
    this.setPanelTab(tab);
    this.setPanelOpen(true);
  }

  setPanelTab(tab: PanelTab): void {
    this.panelTab.set(tab);
    localStorage.setItem(panelTabKey, tab);
    if (tab !== 'golem' && !this.openTabs().includes(tab)) {
      this.setOpenTabs([...this.openTabs(), tab]);
    }
  }

  closeTab(tab: PanelTab): void {
    const open = this.openTabs();
    const index = open.indexOf(tab);
    if (index === -1) {
      return;
    }
    const next = open.filter((item) => item !== tab);
    this.setOpenTabs(next);
    if (this.panelTab() === tab) {
      this.setPanelTab(next[index - 1] ?? 'golem');
    }
  }

  private setOpenTabs(tabs: readonly PanelTab[]): void {
    this.openTabs.set(tabs);
    localStorage.setItem(openTabsKey, JSON.stringify(tabs));
  }

  readonly skillRequest = signal<{ readonly name: string } | null>(null);

  openSkill(name: string): void {
    this.openPanel('skills');
    this.skillRequest.set({ name });
  }

  private setPanelOpen(open: boolean): void {
    this.panelOpen.set(open);
    if (!this.phone()) {
      localStorage.setItem(panelOpenKey, open ? 'open' : 'closed');
      return;
    }
    if (!open) {
      this.panelScreen?.close();
      this.panelScreen = null;
    } else {
      this.panelScreen ??= this.screens.open(() => {
        this.panelScreen = null;
        this.setPanelOpen(false);
      });
    }
  }
}

function readWidth(): number {
  const stored = localStorage.getItem(sidebarWidthKey);
  if (stored === null || stored.trim() === '') {
    return sidebarWidthDefault;
  }
  return clampSidebarWidth(Number(stored));
}

function readBoardChatWidth(): number {
  const width = Number(localStorage.getItem(boardChatKey));
  return Number.isSafeInteger(width) && width >= boardChatMin ? width : boardChatDefault;
}

function readPanelWidth(): number {
  const width = Number(localStorage.getItem(panelWidthKey));
  return Number.isSafeInteger(width) && width >= panelWidthMin ? width : panelWidthDefault;
}

function readOpen(): boolean {
  return localStorage.getItem(sidebarOpenKey) !== 'closed';
}

function readPanelTab(): PanelTab {
  const stored = localStorage.getItem(panelTabKey);
  return isPanelTab(stored) ? stored : 'golem';
}

function readOpenTabs(current: PanelTab): readonly PanelTab[] {
  let stored: unknown;
  try {
    stored = JSON.parse(localStorage.getItem(openTabsKey) ?? '[]');
  } catch {
    stored = [];
  }
  const tabs = Array.isArray(stored)
    ? [...new Set(stored.filter((tab): tab is PanelTab => isPanelTab(tab) && tab !== 'golem'))]
    : [];
  return current === 'golem' || tabs.includes(current) ? tabs : [...tabs, current];
}

function readCollapsed(): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(collapsedSectionsKey) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter((name) => typeof name === 'string') : []);
  } catch {
    return new Set();
  }
}
