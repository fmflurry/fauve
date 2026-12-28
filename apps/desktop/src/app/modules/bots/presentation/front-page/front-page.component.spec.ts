import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterOutlet, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import {
  CompanionFacade,
  type CompanionStage,
} from '@/modules/bots/application/facades/companion.facade';
import { HomeViewState, entryKey, homeViewKey } from '@/modules/bots/core/rules/home-view';
import {
  FrontPage,
  companionPage,
} from '@/modules/bots/presentation/front-page/front-page.component';

@Component({ template: '<p class="golems">Golems</p>' })
class Golems {}
@Component({ template: '<p class="boards">Boards</p>' })
class Boards {}
@Component({ imports: [RouterOutlet], template: '<p class="moss">Moss</p><router-outlet />' })
class Companion {}

const stage = signal<CompanionStage>('ready');
const face = signal<{ id: string } | null>({ id: 'moss' });
const connections = signal<{ id: string }[]>([{ id: 'mini' }]);

async function open(url = '/', load = () => Promise.resolve<typeof Companion>(Companion)) {
  // Another suite can leave the workshop selected in this worker's storage.
  localStorage.removeItem(entryKey);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        {
          path: '',
          component: FrontPage,
          children: [
            { path: '', pathMatch: 'full', component: Golems },
            { path: 'boards', component: Boards },
          ],
        },
      ]),
      { provide: CompanionFacade, useValue: { stage, face } },
      { provide: GatewayConnection, useValue: { connections } },
      { provide: companionPage, useValue: load },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  await harness.fixture.whenStable();
  const shows = async (): Promise<string[]> => {
    await harness.fixture.whenStable();
    harness.detectChanges();
    const host = harness.fixture.nativeElement as HTMLElement;
    return ['moss', 'golems', 'boards'].filter((name) => host.querySelector(`.${name}`) !== null);
  };
  return { harness, shows };
}

describe('FrontPage', () => {
  afterEach(() => {
    stage.set('ready');
    face.set({ id: 'moss' });
    connections.set([{ id: 'mini' }]);
    localStorage.removeItem(homeViewKey);
    localStorage.removeItem(entryKey);
    TestBed.resetTestingModule();
  });

  it('puts the companion in front, with the places beside it', async () => {
    const { harness, shows } = await open();
    expect(await shows()).toEqual(['moss', 'golems']);
    await harness.navigateByUrl('/boards');
    expect(await shows()).toEqual(['moss', 'boards']);
  });

  it('opens the workshop once the owner asks for it, at the same address', async () => {
    const { shows } = await open('/boards');
    TestBed.inject(HomeViewState).select('golems');
    expect(await shows()).toEqual(['boards']);
    TestBed.inject(HomeViewState).meet();
    expect(await shows()).toEqual(['moss', 'boards']);
  });

  it('keeps members, and an app without a server, in the workshop', async () => {
    stage.set('unavailable');
    const { shows } = await open();
    expect(await shows()).toEqual(['golems']);
    stage.set('loading');
    connections.set([]);
    expect(await shows()).toEqual(['golems']);
  });

  it('shapes the first golem at home, and shows the boards without it until then', async () => {
    stage.set('none');
    face.set(null);
    const { harness, shows } = await open('/boards');
    expect(await shows()).toEqual(['boards']);
    await harness.navigateByUrl('/');
    expect(await shows()).toContain('moss');
  });

  it('falls back on the golems when the page of the companion cannot be loaded', async () => {
    const load = vi.fn(() => Promise.reject<typeof Companion>(new Error('offline')));
    const { shows } = await open('/', load);
    expect(await shows()).toEqual(['golems']);
    expect(load).toHaveBeenCalledOnce();
  });
});
