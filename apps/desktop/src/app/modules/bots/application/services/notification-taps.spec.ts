import type { PushTarget } from '@fauve/shared';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { NotificationTaps } from '@/modules/bots/application/services/notification-taps';
import { BrowserPushPort } from '@/modules/bots/core/ports/browser-push.port';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import { HomeViewState, homeViewKey } from '@/modules/bots/core/rules/home-view';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';

const bot = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const companion = '00000000-0000-4000-8000-000000000003';
const other = '00000000-0000-4000-8000-000000000002';

describe('NotificationTaps', () => {
  let selected: string[];
  const clearFilter = vi.fn();
  let launched: string | null;
  let tap: ((botId: string | null, target?: PushTarget) => void) | null;
  let stopped: number;
  let navigations: unknown[];
  let ready: () => void;

  beforeEach(() => {
    selected = [];
    launched = null;
    tap = null;
    stopped = 0;
    navigations = [];
    const prepared = new Promise<void>((resolve) => (ready = resolve));
    TestBed.configureTestingModule({
      providers: [
        NotificationTaps,
        { provide: CompanionFacade, useValue: { greets: (id: string) => id === companion } },
        BoardChanges,
        ChannelChanges,
        { provide: SessionsFacade, useValue: { clearFilter } },
        { provide: GatewayUrlPort, useValue: { prepare: () => prepared } },
        {
          provide: Router,
          useValue: { navigate: (commands: unknown) => navigations.push(commands) },
        },
        {
          provide: BotsFacade,
          useValue: { selectBot: (id: string) => selected.push(id), syncBot: vi.fn() },
        },
        {
          provide: BrowserPushPort,
          useValue: {
            launchBot: () => launched,
            onTap: (handler: (botId: string | null, target?: PushTarget) => void) => {
              tap = handler;
              return () => (stopped += 1);
            },
          },
        },
      ],
    });
  });

  it('opens the golem a notification launched the app on once signed in, then each one tapped later', async () => {
    launched = bot;
    TestBed.inject(NotificationTaps).follow();
    expect(selected).toEqual([]);
    ready();
    await Promise.resolve();
    expect(selected).toEqual([bot]);
    expect(navigations).toEqual([]);
    tap?.(other);
    await Promise.resolve();
    expect(selected).toEqual([bot, other]);
    expect(navigations).toEqual([['/']]);
  });

  it('brings the home screen back to the golems, whichever view it was left on', async () => {
    ready();
    const home = TestBed.inject(HomeViewState);
    home.select('boards');
    TestBed.inject(NotificationTaps).follow();
    tap?.(other);
    await Promise.resolve();
    expect(home.view()).toBe('golems');
    expect(navigations).toEqual([['/']]);
    localStorage.removeItem(homeViewKey);
  });

  it('keeps the companion in front when the news is its own', async () => {
    ready();
    const home = TestBed.inject(HomeViewState);
    home.meet();
    TestBed.inject(NotificationTaps).follow();
    tap?.(companion);
    await Promise.resolve();
    expect(home.met()).toBe(true);
    expect(selected).toEqual([companion]);
    tap?.(other);
    expect(home.met()).toBe(false);
    localStorage.removeItem(homeViewKey);
  });

  it('keeps only the latest tap while the device token loads', async () => {
    launched = bot;
    TestBed.inject(NotificationTaps).follow();
    tap?.(other);
    expect(selected).toEqual([]);
    ready();
    await Promise.resolve();
    expect(selected).toEqual([other]);
  });

  it('reveals fresh messages even behind a phone panel and an old session filter', async () => {
    const sidebar = TestBed.inject(SidebarState);
    sidebar.phone.set(true);
    sidebar.showChat();
    sidebar.togglePanel();
    clearFilter.mockClear();
    TestBed.inject(NotificationTaps).follow();
    ready();
    tap?.(bot);
    await Promise.resolve();
    expect(sidebar.panelOpen()).toBe(false);
    expect(clearFilter).toHaveBeenCalledOnce();
    expect(TestBed.inject(BotsFacade).syncBot).toHaveBeenCalledWith(bot);
  });

  it('opens the day in Agenda without selecting a golem', async () => {
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate');
    TestBed.inject(NotificationTaps).follow();
    ready();
    tap?.(bot, { kind: 'agenda', day: '2098-01-31' });
    await Promise.resolve();
    expect(navigate).toHaveBeenCalledWith(['/plugins'], {
      queryParams: { plugin: 'fauve.agenda', day: '2098-01-31' },
    });
    expect(selected).toEqual([]);
  });

  it('opens the day in Agenda even when the notification has no botId', async () => {
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate');
    TestBed.inject(NotificationTaps).follow();
    ready();
    tap?.(null, { kind: 'agenda', day: '2026-12-30' });
    await Promise.resolve();
    expect(navigate).toHaveBeenCalledWith(['/plugins'], {
      queryParams: { plugin: 'fauve.agenda', day: '2026-12-30' },
    });
    expect(selected).toEqual([]);
  });

  it('opens nothing on a plain launch, and stops listening when its injector goes', () => {
    TestBed.inject(NotificationTaps).follow();
    expect(selected).toEqual([]);
    TestBed.resetTestingModule();
    expect(stopped).toBe(1);
  });

  it('shows the golem chat on a phone instead of leaving the golem list on top', async () => {
    const sidebar = TestBed.inject(SidebarState);
    sidebar.phone.set(true);
    sidebar.setOpen(true);
    launched = bot;
    TestBed.inject(NotificationTaps).follow();
    expect(sidebar.open()).toBe(false);
    sidebar.setOpen(true);
    tap?.(other);
    expect(sidebar.open()).toBe(false);
  });
});
