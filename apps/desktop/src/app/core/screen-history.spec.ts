import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeHistory, settle } from '@/core/fake-history.testing';
import { ScreenHistory, historyHost, screenDepthKey } from '@/core/screen-history';

let fake: FakeHistory;

function start(entry: unknown = { navigationId: 1 }): ScreenHistory {
  fake = new FakeHistory();
  fake.entries = [entry];
  TestBed.configureTestingModule({ providers: [{ provide: historyHost, useValue: fake }] });
  return TestBed.inject(ScreenHistory);
}

const depthHere = (): unknown =>
  (fake.entries[fake.index] as Record<string, unknown>)[screenDepthKey];

describe('ScreenHistory', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('marks the first entry, keeping what the router stored in it', () => {
    start();
    expect(fake.entries).toEqual([{ navigationId: 1, [screenDepthKey]: 0 }]);
  });

  it('closes the first screen with one back when a reload left the depth of an open one', async () => {
    const beforeReload = { navigationId: 1, [screenDepthKey]: 1 };
    const screens = start(beforeReload);
    // The router reads the entry at start and writes it back once its first page is ready.
    fake.history.replaceState(beforeReload, '');
    let open = true;
    screens.open(() => (open = false));

    await fake.back();
    expect(open).toBe(false);
    expect(screens.depth).toBe(0);
  });

  it('stops following the window once it is destroyed', async () => {
    TestBed.inject(ScreenHistory);
    const pop = (depth: number) =>
      window.dispatchEvent(new PopStateEvent('popstate', { state: { [screenDepthKey]: depth } }));
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => void pop(0));
    pop(2);
    await settle();
    expect(go).toHaveBeenCalledExactlyOnceWith(-2);

    TestBed.resetTestingModule();
    pop(2);
    await settle();
    expect(go).toHaveBeenCalledOnce();
  });

  it('closes the screens in the order they opened, one per back, then leaves the app', async () => {
    const screens = start();
    const shown: string[] = ['list'];
    screens.open(() => shown.pop());
    shown.push('chat');
    screens.open(() => shown.pop());
    shown.push('panel');
    expect(fake.entries).toHaveLength(3);

    await fake.back();
    expect(shown).toEqual(['list', 'chat']);
    await fake.back();
    expect(shown).toEqual(['list']);
    expect(screens.depth).toBe(0);
    expect(fake.index).toBe(0);
  });

  it('takes its entry back when a screen is closed in the app, so back goes further', async () => {
    const screens = start();
    let chat = true;
    screens.open(() => (chat = false));
    const dialog = screens.open(() => {
      throw new Error('a dialog closed in the app is not closed again');
    });
    dialog.close();
    await settle();
    expect(fake.index).toBe(1);
    expect(fake.entries).toHaveLength(3);

    await fake.back();
    expect(chat).toBe(false);
    expect(fake.index).toBe(0);
  });

  it('takes two entries back in one step when two screens close in one handler', async () => {
    const screens = start();
    const chat = screens.open(() => undefined);
    const panel = screens.open(() => undefined);
    panel.close();
    chat.close();
    await settle();
    expect(fake.index).toBe(0);
    expect(screens.depth).toBe(0);
  });

  it('pushes a screen opened while a back is on its way after the back lands', async () => {
    const screens = start();
    const first = screens.open(() => undefined);
    first.close();
    let second = true;
    screens.open(() => (second = false));
    await settle();
    expect(fake.index).toBe(1);
    expect(depthHere()).toBe(1);

    await fake.back();
    expect(second).toBe(false);
    expect(fake.index).toBe(0);
  });

  it('leaves the router its own entries, and closes a screen opened over one', async () => {
    const screens = start();
    let chat = true;
    screens.open(() => (chat = false));
    fake.navigate();
    let card = true;
    screens.open(() => (card = false));
    expect(fake.entries.map((entry) => (entry as Record<string, unknown>)[screenDepthKey])).toEqual(
      [0, 1, 1, 2],
    );

    await fake.back();
    expect(card).toBe(false);
    expect(chat).toBe(true);
    await fake.back();
    expect(chat).toBe(true);
    await fake.back();
    expect(chat).toBe(false);
  });

  it('keeps the router entry when a screen leaves because the route changed', async () => {
    const screens = start();
    const dialog = screens.open(() => undefined);
    fake.navigate();
    dialog.close();
    await settle();
    expect(fake.index).toBe(2);
    expect(screens.depth).toBe(0);

    await fake.back();
    expect(fake.index).toBe(0);
  });

  it('lets the router finish a dialog back before navigating to the next page', async () => {
    fake = new FakeHistory();
    const seen: string[] = [];
    fake.addEventListener('popstate', () => setTimeout(() => seen.push('router')));
    TestBed.configureTestingModule({ providers: [{ provide: historyHost, useValue: fake }] });
    const screens = TestBed.inject(ScreenHistory);
    screens.open(() => undefined).close();
    screens.navigateAfterClose(() => seen.push('list'));
    expect(seen).toEqual([]);
    await settle();
    expect(seen).toEqual(['router', 'list']);
  });

  it('ignores a second close of the same screen', async () => {
    const screens = start();
    const chat = screens.open(() => undefined);
    chat.close();
    chat.close();
    await settle();
    expect(fake.index).toBe(0);
  });
});
