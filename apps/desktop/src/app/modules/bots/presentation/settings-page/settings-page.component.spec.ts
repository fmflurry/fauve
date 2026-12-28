import { signal } from '@angular/core';
import { HostMcpFacade } from '@/modules/bots/application/facades/host-mcp.facade';
import { TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { ServerSettingsFacade } from '@/modules/bots/application/facades/server-settings.facade';
import { VoiceFacade } from '@/modules/bots/application/facades/voice.facade';
import { ServerIconImagePort } from '@/modules/bots/core/ports/server-icon-image.port';
import { SettingsPage } from '@/modules/bots/presentation/settings-page/settings-page.component';
import { DesktopUpdates } from '@/core/desktop-updates';
import { UpdateCheck } from '@/core/update-check';
import type { Mock } from 'vitest';
import type { AppFreshness } from '@/core/rules/app-freshness.rule';

class QuietFacade {
  reconnects = 0;
  resets = 0;

  reconnect(): void {
    this.reconnects += 1;
  }

  resetConnection(): void {
    this.resets += 1;
  }
}

describe('SettingsPage', () => {
  let facade: QuietFacade;

  beforeEach(() => {
    localStorage.clear();
    facade = new QuietFacade();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideLocationMocks(),
        { provide: BotsFacade, useValue: facade },
        {
          provide: HostMcpFacade,
          useValue: {
            servers: signal([]),
            loading: signal(false),
            saving: signal(false),
            loaded: signal(true),
            error: signal<string | null>(null),
            load: () => undefined,
            save: () => undefined,
          },
        },
        {
          provide: ContextEditFacade,
          useValue: {
            appleStatus: signal(null),
            appleAccess: signal(null),
            appleAsking: signal(false),
            error: signal(null),
            loadAppleAppsStatus: () => undefined,
            connectAppleApps: () => undefined,
            askAppleAccess: () => undefined,
            connectors: signal([]),
            connectorsHostDevice: signal(true),
            connectorsSaving: signal([]),
            connectorsAsking: signal(false),
            connectorsError: signal(null),
            loadConnectors: () => undefined,
          },
        },
        {
          provide: VoiceFacade,
          useValue: {
            offered: signal(false),
            serverId: signal('server'),
            calling: signal(false),
            stt: async () => ({
              provider: 'parakeet',
              limitCents: 500,
              keySet: false,
              month: '2026-12',
              usedSeconds: 0,
              vocabulary: [],
            }),
            phase: signal('idle'),
            seconds: signal(0),
            notice: signal(null),
            status: signal(null),
            statusError: signal(null),
            load: () => undefined,
            refresh: () => Promise.resolve(),
            install: () => Promise.resolve(),
            cancel: () => undefined,
            dismissNotice: () => undefined,
          },
        },
        {
          provide: ServerSettingsFacade,
          useValue: {
            load: () => undefined,
            settings: signal(null),
            models: signal(null),
            agents: signal([]),
            error: signal(null),
            pairing: signal(null),
            pairingBusy: signal(false),
            pairingError: signal(null),
            installing: signal(null),
            installResult: signal(null),
            versions: signal([]),
            notifications: signal('unsupported'),
            notificationsError: signal(null),
          },
        },
        { provide: ServerIconImagePort, useValue: { shrink: () => Promise.resolve(null) } },
      ],
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('fetches the Usage section only once it opens', async () => {
    const fixture = TestBed.createComponent(SettingsPage);
    const page = fixture.componentInstance;
    fixture.detectChanges();
    expect(page.usagePage()).toBeNull();
    page.openSection('usage');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Connect to a server first');
    await vi.waitFor(() => expect(page.usagePage()?.name).toMatch(/UsageSection$/));
    page.openSection('general');
    page.openSection('usage');
    fixture.detectChanges();
    expect(page.usageFailed()).toBe(false);
  });

  it('adds, edits, switches, and removes a server without showing the token', async () => {
    const fixture = TestBed.createComponent(SettingsPage);
    const page = fixture.componentInstance;
    await fixture.whenStable();
    page.section.set('server');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('fauve-server-settings')).toBeNull();
    page.section.set('servers');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No saved servers');

    page.draftName.set('Loop');
    page.draftUrl.set('http://127.0.0.1:4937');
    page.draftToken.set('');
    await page.submit(new Event('submit'));
    fixture.detectChanges();

    page.draftName.set('Cabin');
    page.draftUrl.set('https://cabin.example:4937');
    page.draftToken.set('cabin-secret');
    await page.submit(new Event('submit'));
    fixture.detectChanges();

    let text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Cabin');
    expect(text).toContain('Token saved for this session');
    expect(text).not.toContain('cabin-secret');
    expect(JSON.stringify(localStorage)).not.toContain('cabin-secret');
    expect(localStorage.getItem('fauve.gatewayToken')).toBeNull();

    const cabin = page.servers().find((server) => server.name === 'Cabin');
    if (cabin === undefined) {
      throw new Error('Cabin was not saved');
    }
    await page.use(cabin.id);
    fixture.detectChanges();
    expect(page.activeId()).toBe(cabin.id);
    expect(fixture.nativeElement.textContent).toContain('Active');
    expect(facade.reconnects).toBe(2);
    expect(
      [...fixture.nativeElement.querySelectorAll('h3')].map((node: Element) =>
        node.textContent?.trim(),
      ),
    ).toEqual(['Saved servers', 'Add a server']);
    page.section.set('server');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('fauve-server-settings')).not.toBeNull();
    page.section.set('servers');
    fixture.detectChanges();

    page.edit(cabin);
    page.draftName.set('Den');
    await page.submit(new Event('submit'));
    fixture.detectChanges();
    text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Den');
    expect(text).toContain('Token saved for this session');
    expect(text).not.toContain('cabin-secret');

    const den = page.servers().find((server) => server.name === 'Den');
    await page.remove(den?.id ?? '');
    fixture.detectChanges();
    text = fixture.nativeElement.textContent as string;
    expect(text).not.toContain('Den');
    expect(text).toContain('Loop');
    expect(text).toContain('Active');
    expect(page.activeId()).not.toBe(den?.id ?? '');
    expect(facade.reconnects).toBe(3);
  });

  it('forgets the last server when it goes and connects to the first one added after it', async () => {
    const fixture = TestBed.createComponent(SettingsPage);
    const page = fixture.componentInstance;
    await fixture.whenStable();
    page.draftName.set('Loop');
    page.draftUrl.set('http://127.0.0.1:4937');
    await page.submit(new Event('submit'));
    expect(facade.reconnects).toBe(1);

    await page.remove(page.activeId() ?? '');
    expect(page.servers()).toEqual([]);
    expect(facade.resets).toBe(1);
    expect(facade.reconnects).toBe(1);

    page.draftName.set('Cabin');
    page.draftUrl.set('https://cabin.example:4937');
    await page.submit(new Event('submit'));
    expect(facade.reconnects).toBe(2);
  });

  it('reloads after the active URL changes and leaves a spare server alone', async () => {
    const fixture = TestBed.createComponent(SettingsPage);
    const page = fixture.componentInstance;
    await fixture.whenStable();
    page.draftName.set('Loop');
    page.draftUrl.set('http://127.0.0.1:4937');
    await page.submit(new Event('submit'));
    page.draftName.set('Cabin');
    page.draftUrl.set('https://cabin.example:4937');
    page.draftToken.set('cabin-secret');
    await page.submit(new Event('submit'));
    expect(facade.reconnects).toBe(1);

    const cabin = page.servers().find((server) => server.name === 'Cabin');
    if (cabin === undefined) {
      throw new Error('Cabin was not saved');
    }
    await page.remove(cabin.id);
    expect(facade.reconnects).toBe(1);
    expect(page.servers().some((server) => server.name === 'Cabin')).toBe(false);

    const loop = page.servers().find((server) => server.name === 'Loop');
    if (loop === undefined) {
      throw new Error('Loop was not saved');
    }
    page.edit(loop);
    page.draftUrl.set('http://127.0.0.1:4938');
    await page.submit(new Event('submit'));
    expect(facade.reconnects).toBe(2);
    expect(page.servers()[0]?.url).toBe('http://127.0.0.1:4938');
  });

  it.each([
    ['server', 'This server'],
    ['nowhere', 'General'],
  ])('opens on the section a link names (%s shows %s)', (section, shown) => {
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: {
        snapshot: { queryParamMap: convertToParamMap({ section }), fragment: null },
        queryParamMap: of(convertToParamMap({ section })),
      },
    });
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('nav button[aria-current="page"]')?.textContent?.trim()).toBe(shown);
  });

  it('goes back through the sections it showed, as the swipe from the edge asks', async () => {
    TestBed.inject(Router).resetConfig([{ path: 'settings', component: SettingsPage }]);
    const harness = await RouterTestingHarness.create('/settings');
    TestBed.inject(Router).setUpLocationChangeListener();
    const host = harness.routeNativeElement as HTMLElement;
    const shown = () => host.querySelector('nav button[aria-current="page"]')?.textContent?.trim();
    const open = async (label: string) => {
      [...host.querySelectorAll<HTMLElement>('nav button')]
        .find((button) => button.textContent?.trim() === label)
        ?.click();
      await harness.fixture.whenStable();
      harness.detectChanges();
    };
    const location = TestBed.inject(Location);
    const back = async () => {
      location.back();
      for (let tick = 0; tick < 5; tick += 1) {
        await new Promise((resolve) => setTimeout(resolve));
      }
      await harness.fixture.whenStable();
      harness.detectChanges();
    };
    await open('Servers');
    await open('Members');
    expect(location.path()).toBe('/settings?section=members');

    await back();
    expect(shown()).toBe('Servers');
    expect(host.querySelector('h1')?.textContent?.trim()).toBe('Servers');
    await back();
    expect(shown()).toBe('General');
  });

  it('opens on General and finds a section by any of its settings', () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const nav = () => [...host.querySelectorAll('nav button')].map((b) => b.textContent?.trim());
    expect(nav()).toEqual([
      'General',
      'Your agent',
      'Servers',
      'This server',
      'Marketplace',
      'Plugins',
      'Usage',
      'Projects and machines',
      'Computers',
      'Members',
      'Secrets',
      'Backups',
    ]);
    expect(host.querySelector('nav button[aria-current="page"]')?.textContent?.trim()).toBe(
      'General',
    );
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'approval';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(nav()).toEqual(['This server']);
    expect(fixture.componentInstance.section()).toBe('server');
    for (const words of [
      'private network',
      'https',
      'vpn',
      'phone',
      'update server',
      'gateway restart',
      'apple reminders',
      'microsoft 365',
      'onedrive',
    ]) {
      search.value = words;
      search.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(nav(), words).toEqual(['This server']);
    }
    search.value = 'tokens';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(nav()).toEqual(['Usage']);
    expect(fixture.componentInstance.section()).toBe('usage');
    search.value = 'accessibility';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(nav()).toEqual(['Computers']);
    expect(fixture.componentInstance.section()).toBe('computers');
    search.value = 'permissions';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(nav()).toEqual(['Members']);
    search.value = 'nothing like it';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(host.querySelector('nav')?.textContent).toContain('No setting matches.');
    expect(host.querySelector('.pane')?.textContent).toContain(
      'No setting matches “nothing like it”.',
    );
    expect(host.querySelector('fauve-combobox')).toBeNull();
  });

  it('sets the interface size and the send shortcut for this device', () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const pick = (name: string, label: string) => {
      host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!.click();
      fixture.detectChanges();
      [...host.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((option) => option.textContent?.includes(label))!
        .click();
      TestBed.tick();
      fixture.detectChanges();
    };
    pick('Interface size', '125%');
    expect(document.documentElement.style.fontSize).toBe('125%');
    expect(localStorage.getItem('fauve.interfaceSize')).toBe('125');
    pick(
      'Send shortcut',
      /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘ Enter to send' : 'Ctrl + Enter to send',
    );
    expect(localStorage.getItem('fauve.sendShortcut')).toBe('mod-enter');
    pick('Interface size', '100%');
    expect(document.documentElement.style.fontSize).toBe('');
  });

  it('lets this device opt for still activity avatars', () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const choice = host.querySelector<HTMLButtonElement>('button[aria-label="Agent activity"]')!;
    expect(choice.textContent).toContain('Animated');
    choice.click();
    fixture.detectChanges();
    [...host.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((o) => o.textContent?.trim() === 'Discreet')!
      .click();
    TestBed.tick();
    fixture.detectChanges();
    expect(choice.textContent).toContain('Discreet');
    expect(localStorage.getItem('fauve.discreetGolems')).toBe('true');
  });

  it('keeps vim keys off until this device turns them on', () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const choice = () => host.querySelector<HTMLButtonElement>('button[aria-label="Vim keys"]')!;
    expect(choice().textContent).toContain('Off');
    choice().click();
    fixture.detectChanges();
    [...host.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((option) => option.textContent?.trim() === 'On')!
      .click();
    TestBed.tick();
    fixture.detectChanges();
    expect(choice().textContent).toContain('On');
    expect(localStorage.getItem('fauve.vimKeys')).toBe('true');
  });

  it('wraps long code lines by default, and scrolls them sideways once picked', () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    TestBed.tick();
    const host = fixture.nativeElement as HTMLElement;
    const root = document.documentElement;
    const choice = () => host.querySelector('button[aria-label="Long lines in code"]');
    expect(choice()?.textContent).toContain('Wrap long lines');
    expect(root.dataset['codeLines']).toBe('wrap');
    host.querySelector<HTMLButtonElement>('button[aria-label="Long lines in code"]')!.click();
    fixture.detectChanges();
    [...host.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((option) => option.textContent?.includes('Scroll sideways'))!
      .click();
    TestBed.tick();
    fixture.detectChanges();
    expect(root.dataset['codeLines']).toBe('scroll');
    expect(localStorage.getItem('fauve.codeLines')).toBe('scroll');
    expect(choice()?.textContent).toContain('Scroll sideways');
  });

  it('asks for the mail app only on an iPhone or iPad, Outlook by default (ADR 0264)', () => {
    const desktop = TestBed.createComponent(SettingsPage);
    desktop.detectChanges();
    const label = 'button[aria-label="Mail app on this device"]';
    expect((desktop.nativeElement as HTMLElement).querySelector(label)).toBeNull();
    desktop.destroy();

    const agent = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
      );
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    TestBed.tick();
    const host = fixture.nativeElement as HTMLElement;
    const choice = () => host.querySelector<HTMLButtonElement>(label);
    expect(choice()?.textContent).toContain('Outlook');
    choice()!.click();
    fixture.detectChanges();
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')].map((option) =>
      option.textContent?.trim(),
    );
    expect(options).toEqual(['Outlook', 'Apple Mail', 'Web link']);
    [...host.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((option) => option.textContent?.includes('Apple Mail'))!
      .click();
    TestBed.tick();
    fixture.detectChanges();
    expect(localStorage.getItem('fauve.mailApp')).toBe('apple-mail');
    expect(choice()?.textContent).toContain('Apple Mail');
    agent.mockRestore();
  });

  describe('version', () => {
    const render = (
      freshness: AppFreshness,
    ): { host: HTMLElement; update: { start: Mock; reload: Mock } } => {
      const update = {
        appVersion: '0.21.0',
        latest: signal<string | null>('0.21.1'),
        serverBehind: signal(false),
        freshness: signal<AppFreshness>(freshness),
        start: vi.fn(),
        reload: vi.fn(),
      };
      TestBed.overrideProvider(UpdateCheck, { useValue: update });
      const fixture = TestBed.createComponent(SettingsPage);
      fixture.detectChanges();
      return { host: fixture.nativeElement as HTMLElement, update };
    };

    it('shows the automatic update choice only on a supported desktop', () => {
      const updates = TestBed.inject(DesktopUpdates);
      const select = vi.spyOn(updates, 'select').mockResolvedValue();
      const fixture = TestBed.createComponent(SettingsPage);
      const host = fixture.nativeElement as HTMLElement;
      const choice = () =>
        host.querySelector<HTMLButtonElement>('button[aria-label="Automatic desktop updates"]');
      fixture.detectChanges();
      expect(choice()).toBeNull();
      updates.enabled.set(true);
      fixture.detectChanges();
      expect(choice()?.textContent).toContain('On');
      choice()!.click();
      fixture.detectChanges();
      [...host.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((option) => option.textContent?.includes('Off'))!
        .click();
      expect(select).toHaveBeenCalledWith('off');
    });

    it("names this app's version and the server's", () => {
      const { host, update } = render('current');
      expect(update.start).toHaveBeenCalledTimes(1);
      expect(host.textContent).toContain('This app: Fauve 0.21.0');
      expect(host.textContent).toContain('Server: Fauve 0.21.1');
      expect(host.querySelector('button[aria-label="Reload Fauve"]')).toBeNull();
    });

    it('says how to rebuild the host when a reload left a served app behind', () => {
      const { host, update } = render('rebuild-host');
      expect(host.querySelector('.version-note')?.textContent).toContain(
        'pnpm --filter @fauve/desktop build',
      );
      expect(update.reload).not.toHaveBeenCalled();
      host.querySelector<HTMLButtonElement>('button[aria-label="Reload Fauve"]')!.click();
      expect(update.reload).toHaveBeenCalledTimes(1);
    });

    it('says a newer build waits for unsent work, and offers to load it now', () => {
      const { host, update } = render('reload');
      expect(host.querySelector('.version-note')?.textContent).toContain('A newer build');
      host.querySelector<HTMLButtonElement>('button[aria-label="Reload Fauve"]')!.click();
      expect(update.reload).toHaveBeenCalledTimes(1);
    });

    it('asks to update an app the server does not serve', () => {
      const { host } = render('update-app');
      expect(host.querySelector('.version-note')?.textContent).toContain('Update this app');
    });
  });

  it('shows chat images small by default, and keeps the size picked on this device', () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    TestBed.tick();
    const host = fixture.nativeElement as HTMLElement;
    const choice = () => host.querySelector<HTMLButtonElement>('button[aria-label="Chat images"]');
    expect(choice()?.textContent).toContain('Small');
    for (const [label, stored] of [
      ['Hidden', 'hidden'],
      ['Full size', 'full'],
    ] as const) {
      choice()!.click();
      fixture.detectChanges();
      [...host.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((option) => option.textContent?.includes(label))!
        .click();
      TestBed.tick();
      fixture.detectChanges();
      expect(localStorage.getItem('fauve.imageSize')).toBe(stored);
      expect(choice()?.textContent).toContain(label);
    }
  });

  it('starts on Fauve and paints the whole app in the picked theme, kept on this device', () => {
    const meta = document.head.appendChild(document.createElement('meta'));
    meta.name = 'theme-color';
    onTestFinished(() => meta.remove());
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    TestBed.tick();
    const host = fixture.nativeElement as HTMLElement;
    const root = document.documentElement;
    const choice = (name: string) =>
      [...host.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input[type="radio"]')].find(
        (input) => input.closest('label')?.textContent?.includes(name),
      )!;
    expect(choice('Fauve').checked).toBe(true);
    expect(root.style.getPropertyValue('--bg')).toBe('#161618');
    expect(meta.content).toBe('#161618');

    choice('Dracula').click();
    TestBed.tick();
    fixture.detectChanges();
    expect(choice('Dracula').checked).toBe(true);
    expect(root.dataset['theme']).toBe('dracula');
    expect(root.style.getPropertyValue('--bg')).toBe('#282a36');
    expect(root.style.getPropertyValue('--accent')).toBe('#bd93f9');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      '#282a36',
    );
    expect(localStorage.getItem('fauve.theme')).toBe('dracula');
  });

  it('finds the theme setting under General by a theme name', () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'catppuccin';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect([...host.querySelectorAll('nav button')].map((b) => b.textContent?.trim())).toEqual([
      'General',
    ]);
  });

  it('finds the code lines setting under General', () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'wrap code';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect([...host.querySelectorAll('nav button')].map((b) => b.textContent?.trim())).toEqual([
      'General',
    ]);
  });

  it('keeps the sidebar in place while the settings scroll', () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const side = (fixture.nativeElement as HTMLElement).querySelector('.side') as Element;
    const style = getComputedStyle(side);
    expect(style.position).toBe('sticky');
    expect(style.top).toBe('0px');
    expect(style.alignSelf).toBe('start');
    expect(style.overflowY).toBe('auto');
  });
});
