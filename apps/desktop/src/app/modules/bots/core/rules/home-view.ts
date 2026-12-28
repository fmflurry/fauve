import { Injectable, InjectionToken, computed, signal, untracked } from '@angular/core';
import type { Place } from '@fauve/shared';
import { samePlace } from '@/modules/bots/core/rules/places';

export const homeViews = ['golems', 'boards', 'sketches', 'channels', 'plugins'] as const;
export type HomeView = (typeof homeViews)[number];

export const homeViewKey = 'fauve.homeView';

export function isHomeView(value: unknown): value is HomeView {
  return typeof value === 'string' && (homeViews as readonly string[]).includes(value);
}

export function homeViewPath(view: HomeView): string {
  return view === 'golems' ? '/' : `/${view}`;
}

/** Who meets the owner when the app opens: their companion golem, or the workshop with every golem. */
export const entries = ['companion', 'workshop'] as const;
export type Entry = (typeof entries)[number];

export const entryKey = 'fauve.entry';

export const InHome = new InjectionToken<boolean>('InHome', { factory: () => false });

/** The companion on screen, and what is open beside it. */
export type OnStage = { readonly botId: string; readonly place: Place | null };

/** The companion that the conversation is with. */
export type TalkPartner = { readonly server: string; readonly botId: string };

/** The conversation with the companion that is open, or that opens on the way back to it. */
export type OpenTalk = TalkPartner & {
  /** The place under it. It is open there again too, after the work or the settings. */
  readonly over: Place | null;
  /** It waits with a long answer. The owner did not leave it open. */
  readonly unread: boolean;
};

/** Whether the conversation is open again where the companion now stands. */
export function comesBack(talk: OpenTalk | null, place: Place | null): boolean {
  return talk !== null && (place === null || samePlace(talk.over, place));
}

/** It no longer opens over a place, only with the companion alone. */
export function onlyAtHome(talk: OpenTalk | null): OpenTalk | null {
  return talk === null ? null : { ...talk, over: null };
}

/** The answer it waits with was read. What the owner left open stays open. */
export function answerRead(talk: OpenTalk | null): OpenTalk | null {
  return talk?.unread === true ? null : talk;
}

@Injectable({ providedIn: 'root' })
export class HomeViewState {
  /** The bundled wizard already offered agents before opening this gateway's workspace. */
  readonly agentsReviewedOn = signal<string | null>(null);
  readonly view = signal<HomeView>(readView());
  private readonly entryState = signal<Entry>(readEntry());
  readonly entry = this.entryState.asReadonly();
  private readonly mode = signal<Entry | 'all-golems'>(this.entryState());
  /** The companion is in front, and the workshop behind it. */
  readonly met = computed(() => this.mode() === 'companion');
  readonly allGolems = computed(() => this.mode() === 'all-golems');
  /** Null while the companion is not on screen, in the settings or in the workshop. */
  readonly onStage = signal<OnStage | null>(null);
  private readonly inTalk = signal<OpenTalk | null>(null);

  select(selection: HomeView | 'all-golems'): void {
    const view = selection === 'all-golems' ? 'golems' : selection;
    this.mode.set(selection === 'all-golems' ? 'all-golems' : 'workshop');
    this.view.set(view);
    keep(homeViewKey, view);
  }

  meet(): void {
    this.mode.set('companion');
  }

  enterBy(entry: Entry): void {
    this.entryState.set(entry);
    this.mode.set(entry);
    keep(entryKey, entry);
  }

  openTalk(partner: TalkPartner | null, over: Place | null): void {
    this.inTalk.set(partner && { ...partner, over, unread: false });
  }

  /** A long answer waits in the conversation until the way back. */
  keepUnread(partner: TalkPartner | null): void {
    this.inTalk.update((talk) => talk ?? (partner && { ...partner, over: null, unread: true }));
  }

  answerRead(): void {
    this.inTalk.update(answerRead);
  }

  keepTalkAtHome(): void {
    this.inTalk.update(onlyAtHome);
  }

  endTalk(): void {
    this.inTalk.set(null);
  }

  /** Not tracked: the effect that asks also changes the conversation. */
  talkComesBack(place: Place | null): boolean {
    return comesBack(untracked(this.inTalk), place);
  }

  /** `botId` is null until the server has answered, and when it names no companion. Not tracked. */
  talksElsewhere(server: string, botId: string | null): boolean {
    const talk = untracked(this.inTalk);
    return talk !== null && (talk.server !== server || (botId !== null && talk.botId !== botId));
  }
}

function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Kept for this session only, as in a private window.
  }
}

function readEntry(): Entry {
  try {
    return localStorage.getItem(entryKey) === 'workshop' ? 'workshop' : 'companion';
  } catch {
    return 'companion';
  }
}

function readView(): HomeView {
  try {
    const stored = localStorage.getItem(homeViewKey);
    return isHomeView(stored) ? stored : 'golems';
  } catch {
    return 'golems';
  }
}
