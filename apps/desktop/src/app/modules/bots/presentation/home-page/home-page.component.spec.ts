import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Board, BoardSummary } from '@fauve/shared';
import { Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ProviderUsageFacade } from '@/modules/bots/application/facades/provider-usage.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import { HomeViewState, homeViewKey } from '@/modules/bots/core/rules/home-view';
import {
  SidebarState,
  sidebarOpenKey,
  sidebarWidthKey,
} from '@/modules/bots/core/rules/sidebar-state';
import { ChatPage } from '@/modules/bots/presentation/chat-page/chat-page.component';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { HomePage } from '@/modules/bots/presentation/home-page/home-page.component';
import { SketchesPage } from '@/modules/bots/presentation/sketches-page/sketches-page.component';

@Component({ selector: 'fauve-chat-page', template: '<p class="stub-chat">Golems</p>' })
class StubChatPage {}

const at = '2026-11-26T10:00:00.000Z';

const endpoint = {
  get: (): Promise<unknown> =>
    Promise.resolve({
      sketches: [
        {
          id: 's1',
          title: 'Checkout flow',
          boardId: null,
          boardName: null,
          cardId: null,
          cardTitle: null,
          screenshotId: null,
          mode: null,
          golemId: null,
          diagram: '',
          diagramStatus: null,
          diagramError: null,
          createdAt: at,
          updatedAt: at,
        },
      ],
    }),
};

const noBoards = {
  list: (): Observable<BoardSummary[]> => of([]),
  get: (): Observable<Board> => throwError(() => new Error('no board')),
};

async function open(): Promise<{ harness: RouterTestingHarness; host: HTMLElement }> {
  TestBed.configureTestingModule({
    imports: [HomePage],
    providers: [
      provideRouter([
        { path: '', component: HomePage },
        { path: 'sketches', component: SketchesPage, children: [{ path: '', children: [] }] },
      ]),
      BoardChanges,
      ChannelChanges,
      SketchChanges,
      { provide: ProviderUsageFacade, useValue: { providers: signal([]), load: vi.fn() } },
      { provide: BoardsUseCase, useValue: noBoards },
      { provide: GatewayEndpoint, useValue: endpoint },
      { provide: GatewayUrlPort, useValue: {} },
      {
        provide: BotsFacade,
        useValue: {
          bots: signal([{ id: 'g1', name: 'Builder', appearance: null }]),
          loadBots: vi.fn(),
        },
      },
    ],
  });
  TestBed.overrideComponent(HomePage, {
    remove: { imports: [ChatPage] },
    add: { imports: [StubChatPage] },
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/', HomePage);
  await settle(harness);
  const host = harness.routeNativeElement;
  if (host === null) {
    throw new Error('the home page did not render');
  }
  return { harness, host };
}

async function settle(harness: RouterTestingHarness): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    harness.detectChanges();
    await harness.fixture.whenStable();
  }
  harness.detectChanges();
}

function views(host: HTMLElement): HTMLAnchorElement[] {
  return [...host.querySelectorAll<HTMLAnchorElement>('fauve-workspace-switch a')];
}

describe('HomePage', { timeout: 20_000 }, () => {
  afterEach(() => {
    localStorage.removeItem(homeViewKey);
    localStorage.removeItem(sidebarWidthKey);
    localStorage.removeItem(sidebarOpenKey);
    TestBed.resetTestingModule();
  });

  it('opens on the golems when no view was picked', async () => {
    localStorage.removeItem(homeViewKey);
    const { host } = await open();

    expect(host.querySelector('.stub-chat')).not.toBeNull();
    expect(host.querySelector('fauve-sketches-page')).toBeNull();
  });

  it('shows the last view picked in place, with the switch keeping the home route', async () => {
    localStorage.setItem(homeViewKey, 'sketches');
    const { harness, host } = await open();

    expect(host.querySelector('.stub-chat')).toBeNull();
    expect(host.querySelector('fauve-sketches-page .tile')?.textContent).toContain('Checkout flow');
    expect(TestBed.inject(Router).url).toBe('/');
    const links = views(host);
    expect(links.map((link) => link.textContent?.trim())).toEqual([
      'Golems',
      'Boards',
      'Sketches',
      'Channels',
      'Plugins',
    ]);
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/', '/', '/', '/', '/']);
    expect(links[2]?.getAttribute('aria-current')).toBe('page');
    expect(host.querySelector('fauve-sketches-page a.back')).toBeNull();

    links[0]?.click();
    await settle(harness);
    expect(host.querySelector('.stub-chat')).not.toBeNull();
    expect(host.querySelector('fauve-sketches-page')).toBeNull();
    expect(localStorage.getItem(homeViewKey)).toBe('golems');
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('switches the view when the state changes, and remembers it', async () => {
    localStorage.removeItem(homeViewKey);
    const { harness, host } = await open();

    TestBed.inject(HomeViewState).select('sketches');
    await settle(harness);
    expect(host.querySelector('fauve-sketches-page')).not.toBeNull();
    expect(localStorage.getItem(homeViewKey)).toBe('sketches');
  });

  it('keeps the view routes: a view picked at its own route is the one home opens on', async () => {
    localStorage.removeItem(homeViewKey);
    const { harness } = await open();

    await harness.navigateByUrl('/sketches', SketchesPage);
    await settle(harness);
    const host = harness.routeNativeElement as HTMLElement;
    expect(views(host).map((link) => link.getAttribute('href'))).toEqual([
      '/',
      '/boards',
      '/sketches',
      '/channels',
      '/plugins',
    ]);
    expect(host.querySelector('a.back')).toBeNull();

    TestBed.inject(SidebarState).phone.set(true);
    harness.detectChanges();
    expect(host.querySelector('a.back')?.getAttribute('href')).toBe('/');

    host.querySelector<HTMLAnchorElement>('a.back')?.click();
    await settle(harness);
    expect(localStorage.getItem(homeViewKey)).toBe('golems');
    expect(TestBed.inject(Router).url).toBe('/');
    expect(harness.routeNativeElement?.querySelector('.stub-chat')).not.toBeNull();
  });

  it('swaps Golems and another view in one frame, never an empty one, either way', async () => {
    const { harness, host } = await open();
    const home = TestBed.inject(HomeViewState);
    const shown = (): string[] =>
      [
        host.querySelector('.stub-chat') ? 'golems' : null,
        host.querySelector('fauve-boards-page') ? 'boards' : null,
        host.querySelector('fauve-channels-page') ? 'channels' : null,
      ].filter((view): view is string => view !== null);
    expect(shown()).toEqual(['golems']);

    home.select('channels');
    harness.detectChanges();
    expect(shown()).toEqual(['golems']);
    await settle(harness);
    expect(shown()).toEqual(['channels']);

    home.select('golems');
    harness.detectChanges();
    expect(shown()).toEqual(['golems']);
    await settle(harness);
    home.select('boards');
    await settle(harness);
    expect(shown()).toEqual(['boards']);
    home.select('golems');
    harness.detectChanges();
    expect(shown()).toEqual(['golems']);
    home.select('boards');
    harness.detectChanges();
    expect(shown()).toEqual(['boards']);
  });

  it('gives every view the one side panel width, and switching views never changes it', async () => {
    localStorage.setItem(homeViewKey, 'sketches');
    localStorage.setItem(sidebarWidthKey, '360');
    const { harness, host } = await open();
    const columns = (): string | undefined =>
      host.querySelector<HTMLElement>('.page')?.style.gridTemplateColumns;

    expect(host.querySelector('fauve-sketches-page')).not.toBeNull();
    expect(columns()).toBe('360px minmax(0, 1fr)');

    TestBed.inject(HomeViewState).select('boards');
    await settle(harness);
    expect(host.querySelector('fauve-boards-page')).not.toBeNull();
    expect(columns()).toBe('360px minmax(0, 1fr)');

    TestBed.inject(SidebarState).setWidth(300);
    TestBed.inject(HomeViewState).select('sketches');
    await settle(harness);
    expect(columns()).toBe('300px minmax(0, 1fr)');

    host.querySelector<HTMLButtonElement>('fauve-side-panel-toggle button')?.click();
    await settle(harness);
    expect(host.querySelector('#fauve-side-panel')).toBeNull();
    TestBed.inject(HomeViewState).select('boards');
    await settle(harness);
    expect(host.querySelector('fauve-boards-page')).not.toBeNull();
    expect(host.querySelector('#fauve-side-panel')).toBeNull();
    expect(host.querySelector('fauve-side-panel-toggle button')?.getAttribute('aria-label')).toBe(
      'Show side panel',
    );
  });
});
