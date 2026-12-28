import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HomeViewState,
  answerRead,
  comesBack,
  entryKey,
  homeViewKey,
  homeViewPath,
  isHomeView,
  onlyAtHome,
  type OpenTalk,
} from '@/modules/bots/core/rules/home-view';

describe('HomeViewState', () => {
  afterEach(() => {
    localStorage.removeItem(homeViewKey);
    TestBed.resetTestingModule();
  });

  it('opens on the golems until the owner picks another view', () => {
    localStorage.removeItem(homeViewKey);
    expect(TestBed.inject(HomeViewState).view()).toBe('golems');
  });

  it('remembers the last view picked on this device', () => {
    TestBed.inject(HomeViewState).select('channels');
    expect(localStorage.getItem(homeViewKey)).toBe('channels');

    TestBed.resetTestingModule();
    expect(TestBed.inject(HomeViewState).view()).toBe('channels');
  });

  it('falls back to the golems for a stored value it does not know', () => {
    localStorage.setItem(homeViewKey, 'settings');
    expect(TestBed.inject(HomeViewState).view()).toBe('golems');
  });
});

describe('the front door', () => {
  // The files of this suite can share one browser storage.
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('meets the companion first, and leaves it for any view behind it', () => {
    const home = TestBed.inject(HomeViewState);
    expect(home.entry()).toBe('companion');
    expect(home.met()).toBe(true);
    home.select('boards');
    expect(home.met()).toBe(false);
    expect(home.view()).toBe('boards');
    home.meet();
    expect(home.met()).toBe(true);
    expect(home.view()).toBe('boards');
  });

  it('opens All golems temporarily without changing the preferred entry', () => {
    const home = TestBed.inject(HomeViewState);
    home.enterBy('workshop');
    home.meet();
    home.select('all-golems');
    expect(home.met()).toBe(false);
    expect(home.view()).toBe('golems');
    expect(home.allGolems()).toBe(true);
    expect(home.entry()).toBe('workshop');
    home.meet();
    expect(home.allGolems()).toBe(false);
    home.select('golems');
    expect(home.allGolems()).toBe(false);
  });

  it('remembers on this device that the owner prefers the golem list', () => {
    TestBed.inject(HomeViewState).enterBy('workshop');
    expect(localStorage.getItem(entryKey)).toBe('workshop');
    TestBed.resetTestingModule();
    const home = TestBed.inject(HomeViewState);
    expect(home.entry()).toBe('workshop');
    expect(home.met()).toBe(false);
    home.enterBy('companion');
    expect(home.met()).toBe(true);
  });
});

describe('home views', () => {
  it('knows the four views and the route each keeps', () => {
    expect(['golems', 'boards', 'sketches', 'channels'].every(isHomeView)).toBe(true);
    expect(isHomeView('settings')).toBe(false);
    expect(isHomeView(null)).toBe(false);
    expect(homeViewPath('golems')).toBe('/');
    expect(homeViewPath('boards')).toBe('/boards');
    expect(homeViewPath('sketches')).toBe('/sketches');
    expect(homeViewPath('channels')).toBe('/channels');
  });
});

describe('the conversation that was left open', () => {
  const web = { kind: 'boards', id: 'web' } as const;
  const talk: OpenTalk = { server: 'home', botId: 'moss', over: web, unread: false };

  it('comes back at home, and over the place it covered', () => {
    expect(comesBack(talk, null)).toBe(true);
    expect(comesBack(talk, { ...web })).toBe(true);
    expect(comesBack(talk, { kind: 'boards', id: null })).toBe(false);
    expect(comesBack(onlyAtHome(talk), web)).toBe(false);
    expect(comesBack(onlyAtHome(talk), null)).toBe(true);
    expect(comesBack(null, null)).toBe(false);
    expect(onlyAtHome(null)).toBeNull();
  });

  it('ends with its answer only when nothing else opened it', () => {
    expect(answerRead({ ...talk, unread: true })).toBeNull();
    expect(answerRead(talk)).toBe(talk);
    expect(answerRead(null)).toBeNull();
  });
});

describe('the conversation that HomeViewState keeps', () => {
  const web = { kind: 'boards', id: 'web' } as const;
  const moss = { server: 'home', botId: 'moss' };
  let home: HomeViewState;

  beforeEach(() => (home = TestBed.inject(HomeViewState)));
  afterEach(() => TestBed.resetTestingModule());

  it('comes back until it ends', () => {
    expect(home.talkComesBack(null)).toBe(false);
    home.openTalk(moss, web);
    expect(home.talkComesBack(web)).toBe(true);
    home.keepTalkAtHome();
    expect(home.talkComesBack(web)).toBe(false);
    expect(home.talkComesBack(null)).toBe(true);
    home.endTalk();
    expect(home.talkComesBack(null)).toBe(false);
  });

  it('waits with a long answer only until the owner has read it', () => {
    home.keepUnread(moss);
    expect(home.talkComesBack(null)).toBe(true);
    home.answerRead();
    expect(home.talkComesBack(null)).toBe(false);
  });

  it('stays open over its place when a long answer comes too', () => {
    home.openTalk(moss, web);
    home.keepUnread(moss);
    home.answerRead();
    expect(home.talkComesBack(web)).toBe(true);
  });

  it('is with nobody while the companion is not known', () => {
    home.openTalk(null, web);
    home.keepUnread(null);
    expect(home.talkComesBack(null)).toBe(false);
  });

  it('is elsewhere on another server or with another companion', () => {
    expect(home.talksElsewhere('office', 'fern')).toBe(false);
    home.openTalk(moss, null);
    expect(home.talksElsewhere('home', 'moss')).toBe(false);
    expect(home.talksElsewhere('home', null)).toBe(false);
    expect(home.talksElsewhere('home', 'fern')).toBe(true);
    expect(home.talksElsewhere('office', null)).toBe(true);
  });
});
