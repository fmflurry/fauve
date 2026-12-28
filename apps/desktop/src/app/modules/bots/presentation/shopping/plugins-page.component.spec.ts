import { Component, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { UserPlugin } from '@fauve/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';
import { PlaceStage } from '@/modules/bots/core/rules/places';
import { PluginAppearance } from '@/modules/bots/presentation/user-plugins/plugin-appearance.component';
import { PluginPanel } from '@/modules/bots/presentation/user-plugins/plugin-panel.component';
import { WorkspaceSwitch } from '@/modules/bots/presentation/workspace-switch/workspace-switch.component';
import { PluginsPage } from './plugins-page.component';
import { ShoppingListView } from './shopping-list.component';

@Component({ selector: 'fauve-plugin-appearance', template: '<ng-content />' })
class AppearanceStub {
  readonly plugin = input<unknown>();
  readonly editing = input(false);
  readonly open = signal(false);
  readonly recordsPreview = signal(null);
  readonly shoppingPreview = signal(null);
}
@Component({ selector: 'fauve-plugin-panel', template: '<p class="panel">{{ name() }}</p>' })
class PanelStub {
  readonly plugin = input.required<UserPlugin>();
  readonly locked = input(false);
  readonly requestedRow = input<string | null>();
  readonly preview = input<unknown>();
  readonly draft = signal(null);
  readonly name = () => this.plugin().manifest.name;
}
@Component({ selector: 'fauve-shopping-list', template: '<p class="shopping">Milk</p>' })
class ShoppingStub {
  readonly mode = input('');
  readonly inert = input(false);
  readonly preview = input<unknown>();
  readonly editingVisible = signal(false);
}
@Component({ selector: 'fauve-workspace-switch', template: '' })
class SwitchStub {
  readonly active = input('');
}

const plugin = (id: string, name: string, rows: number, calendar = false): UserPlugin =>
  ({
    manifest: { id, name, description: `About ${name}`, calendar: calendar ? {} : undefined },
    enabled: true,
    rows: Array.from({ length: rows }, (_, index) => ({ id: `${index}` })),
    template: null,
  }) as unknown as UserPlugin;

describe('PluginsPage', () => {
  const agenda = signal<{ enabled: boolean } | null>(null);
  const active = signal<UserPlugin[]>([]);
  const list = signal<unknown>({ enabled: true, template: null });

  beforeEach(() => {
    agenda.set(null);
    active.set([plugin('books', 'Books', 2), plugin('days', 'Days', 0, true)]);
    list.set({ enabled: true, template: null });
  });

  async function open(url: string, beside: boolean) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'plugins', component: PluginsPage }]),
        ...(beside ? [PlaceStage] : []),
        {
          provide: GatewayConnection,
          useValue: {
            activeId: signal('mini'),
            url: signal('http://mini'),
            prepare: () => Promise.resolve(),
          },
        },
        {
          provide: BotsFacade,
          useValue: { connectionStatus: signal('Connected to http://mini'), loadBots: vi.fn() },
        },
      ],
    });
    TestBed.overrideComponent(PluginsPage, {
      remove: {
        imports: [PluginAppearance, PluginPanel, ShoppingListView, WorkspaceSwitch],
        providers: [ShoppingFacade, UserPluginsFacade],
      },
      add: {
        imports: [AppearanceStub, PanelStub, ShoppingStub, SwitchStub],
        providers: [
          {
            provide: ShoppingFacade,
            useValue: {
              list,
              remaining: signal([1, 2, 3]),
              view: signal(null),
              error: signal(''),
              connected: signal(true),
              follow: vi.fn(),
              refresh: vi.fn(),
            },
          },
          {
            provide: UserPluginsFacade,
            useValue: { active, agenda, error: signal('') },
          },
        ],
      },
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, PluginsPage);
    harness.detectChanges();
    return { harness, host: harness.fixture.nativeElement as HTMLElement };
  }
  const said = (): string | undefined => TestBed.inject(PlaceStage).talk()?.line;

  it('lays the plugins out beside the companion, each at its own address', async () => {
    const { harness, host } = await open('/plugins', true);
    const tiles = [...host.querySelectorAll('fauve-plugin-shelf a.tile:not(.fresh)')];
    expect(tiles.map((tile) => tile.querySelector('strong')?.textContent)).toEqual([
      'Shopping List',
      'Books',
      'Days',
    ]);
    expect(tiles.map((tile) => tile.querySelector('.foot')?.textContent)).toEqual([
      '3 things to buy',
      '2 entries',
      'Calendar',
    ]);
    expect(tiles[1]?.getAttribute('href')).toBe('/plugins?plugin=books');
    expect(host.querySelector('aside')).toBeNull();
    expect(said()).toContain('3 plugins');

    await harness.navigateByUrl('/plugins?plugin=books');
    harness.detectChanges();
    expect(host.querySelector('.panel')?.textContent).toBe('Books');
    expect(said()).toBe('2 entries in Books.');
    await harness.navigateByUrl('/plugins?plugin=days');
    harness.detectChanges();
    expect(said()).toBe('Here is Days.');
    await harness.navigateByUrl('/plugins?plugin=shopping');
    harness.detectChanges();
    expect(host.querySelector('.shopping')).not.toBeNull();
    expect(said()).toBe('3 entries in the shopping list.');
    host.querySelector<HTMLAnchorElement>('a.to-shelf')?.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/plugins');
  });

  it('shows the built-in calendar beside the companion separately from an installed agenda', async () => {
    active.set([plugin('agenda', 'Agenda', 1, true)]);
    const { harness, host } = await open('/plugins', true);
    const target = () => host.querySelector('a[href="/plugins?plugin=fauve.agenda"]');
    expect(target()).toBeNull();
    agenda.set({ enabled: true });
    harness.detectChanges();
    expect(target()?.textContent).toContain('Fauve Calendar');
    expect(host.querySelector('a[href="/plugins?plugin=agenda"]')).not.toBeNull();
    expect(said()).toContain('3 plugins');
  });

  it('keeps its own list in the workshop, open on the plugin that the address names', async () => {
    const { harness, host } = await open('/plugins?plugin=books&row=one', false);
    expect(host.querySelector('fauve-plugin-shelf')).toBeNull();
    expect(host.querySelector('aside a[aria-current="page"]')?.textContent).toContain('Books');
    expect(host.querySelector('.panel')?.textContent).toBe('Books');
    host.querySelector<HTMLAnchorElement>('aside a[aria-label="Shopping List"]')?.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/plugins?plugin=shopping');
    harness.detectChanges();
    expect(host.querySelector('.shopping')).not.toBeNull();
  });
});
