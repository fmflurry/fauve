import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ProviderUsage } from '@fauve/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  ProviderUsageFacade,
  type ProviderSignIn,
} from '@/modules/bots/application/facades/provider-usage.facade';
import { ProviderUsagePanel } from '@/modules/bots/presentation/provider-usage/provider-usage.component';

const fromNow = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString();

const providers: ProviderUsage[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    state: 'ok',
    windows: [
      { id: '5h', usedPercent: 4, resetsAt: fromNow(1) },
      { id: 'week', usedPercent: 97.4, resetsAt: fromNow(30) },
    ],
    message: null,
    canSignIn: false,
  },
  {
    id: 'codex',
    label: 'Codex',
    state: 'signed-out',
    windows: [],
    message: 'Not signed in on the host',
    canSignIn: false,
  },
];

function render(usage: ProviderUsage[] = providers, loading = false, error: string | null = null) {
  const facade = {
    providers: signal(usage),
    loading: signal(loading),
    error: signal(error),
    load: vi.fn(),
    reload: vi.fn(),
    refresh: vi.fn(),
    signIn: signal<ProviderSignIn | null>(null),
    startSignIn: vi.fn(),
    submitCode: vi.fn(),
    confirmSignIn: vi.fn(),
    cancelSignIn: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [ProviderUsagePanel],
    providers: [{ provide: ProviderUsageFacade, useValue: facade }],
  });
  const fixture = TestBed.createComponent(ProviderUsagePanel);
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement, facade };
}

const text = (node: Element | null | undefined): string =>
  node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('provider usage panel', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('draws one row per window the provider has, and none it does not', () => {
    const { host } = render();
    const cards = [...host.querySelectorAll('.provider')];
    expect(cards[0]?.querySelector('.provider-name .harness-logo-claude')).not.toBeNull();
    expect(cards[1]?.querySelector('.provider-name .harness-logo-codex')).not.toBeNull();
    expect(cards.map((card) => text(card.querySelector('.provider-name')))).toEqual([
      'Claude Code',
      'Codex',
    ]);
    const meters = [...cards[0]!.querySelectorAll('.meter')];
    expect(meters.map((meter) => text(meter.querySelector('.window')))).toEqual(['5h', 'Week']);
    expect(meters.map((meter) => text(meter.querySelector('.value')))).toEqual([
      '4% used',
      '97.4% used',
    ]);
    expect(meters.map((meter) => text(meter.querySelector('.left')))).toEqual([
      '96% left',
      '2.6% left',
    ]);
    expect(text(host)).not.toContain('Month');
    expect(cards[1]!.querySelectorAll('.meter')).toHaveLength(0);
    expect(text(cards[1])).toContain('Not signed in on the host');
  });

  it('opens above its button, inside the window, over the left panel or the floating button', () => {
    const { host, fixture } = render();
    const trigger = host.querySelector<HTMLElement>('.trigger');
    const popover = host.querySelector<HTMLElement>('.providers');
    const at = (left: number, top: number): void => {
      trigger!.getBoundingClientRect = () =>
        ({ left, right: left + 40, top, bottom: top + 40 }) as DOMRect;
      fixture.componentInstance.place();
    };
    vi.stubGlobal('innerWidth', 1200);
    vi.stubGlobal('innerHeight', 800);
    at(190, 744);
    expect(popover?.style.left).toBe('8px');
    expect(popover?.style.right).toBe('auto');
    expect(popover?.style.bottom).toBe('64px');
    expect(popover?.style.maxHeight).toBe('728px');
    at(500, 744);
    expect(popover?.style.left).toBe('268px');
    vi.stubGlobal('innerWidth', 390);
    at(334, 600);
    expect(popover?.style.left).toBe('102px');
    expect(popover?.style.bottom).toBe('208px');
  });

  it('names each meter for a screen reader, with its percentage and reset time', () => {
    const { host } = render();
    const meter = host.querySelector('[role="meter"]');
    expect(meter?.getAttribute('aria-valuenow')).toBe('4');
    expect(meter?.getAttribute('aria-label')).toBe('Claude Code 5h');
    expect(meter?.getAttribute('aria-valuetext')).toMatch(/^4% used, 96% left, Resets in /);
  });

  it('says why usage could not be read, and offers the refresh', () => {
    const { host } = render([], false, 'Gateway unavailable');
    expect(text(host.querySelector('.error'))).toBe('Gateway unavailable');
    expect(host.querySelector('.refresh')).not.toBeNull();
  });

  it('offers a button that opens the usage in a popover', () => {
    const { host } = render();
    const button = host.querySelector<HTMLButtonElement>('button.trigger');
    const popover = host.querySelector<HTMLElement>('.providers');
    expect(button?.getAttribute('aria-label')).toBe('Providers');
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(popover?.hasAttribute('popover')).toBe(true);
    expect(popover?.id).toMatch(/^fauve-providers-\d+$/);
    expect(button?.getAttribute('popovertarget')).toBe(popover?.id);
  });

  it('marks the button while the popover is open, and reads usage again on each opening', () => {
    const { fixture, host, facade } = render();
    const button = host.querySelector<HTMLButtonElement>('button.trigger');
    const popover = host.querySelector<HTMLElement>('.providers');
    expect(facade.load).toHaveBeenCalledTimes(1);
    expect(facade.reload).not.toHaveBeenCalled();

    popover?.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' }));
    fixture.detectChanges();
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(button?.classList.contains('active')).toBe(true);
    expect(facade.reload).toHaveBeenCalledTimes(1);

    popover?.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'closed' }));
    fixture.detectChanges();
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(button?.classList.contains('active')).toBe(false);
    expect(facade.reload).toHaveBeenCalledTimes(1);
  });

  it('opens on click, its foot 8 px above the button', () => {
    const { host } = render();
    const button = host.querySelector<HTMLButtonElement>('button.trigger')!;
    const popover = host.querySelector<HTMLElement>('.providers')!;
    button.getBoundingClientRect = () => ({ left: 8, right: 44, top: 700, bottom: 736 }) as DOMRect;
    button.click();
    expect(popover.style.left).toBe('8px');
    expect(popover.style.bottom).toBe(`${window.innerHeight - 692}px`);
    expect(popover.style.maxHeight).toBe('684px');
  });

  it('follows a window resize while open, and stays put while closed', () => {
    const { fixture, host } = render();
    const button = host.querySelector<HTMLButtonElement>('button.trigger')!;
    const popover = host.querySelector<HTMLElement>('.providers')!;
    button.getBoundingClientRect = () => ({ left: 8, right: 44, top: 300, bottom: 336 }) as DOMRect;
    window.dispatchEvent(new Event('resize'));
    expect(popover.style.maxHeight).toBe('');

    popover.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' }));
    fixture.detectChanges();
    window.dispatchEvent(new Event('resize'));
    expect(popover.style.maxHeight).toBe('284px');
  });

  it('asks the host for a fresh read on refresh', () => {
    const { host, facade } = render();
    (host.querySelector('.refresh') as HTMLButtonElement).click();
    expect(facade.refresh).toHaveBeenCalledTimes(1);
  });

  it('offers Sign in for signed-out providers and Update sign-in for signed-in providers the host can sign in', () => {
    const { host, facade, fixture } = render([
      { ...providers[0]!, canSignIn: true },
      { ...providers[1]!, canSignIn: false },
      { ...providers[1]!, id: 'claude-2', label: 'Claude Code', canSignIn: true },
      {
        id: 'vibe',
        label: 'Mistral Vibe',
        state: 'unavailable',
        windows: [],
        message: 'Signed in on the host; no usage is reported',
        canSignIn: true,
      },
    ]);
    const signInButtons = [...host.querySelectorAll<HTMLButtonElement>('.provider .action')];
    expect(signInButtons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Sign in to Claude Code',
    ]);
    signInButtons[0]?.click();
    expect(facade.startSignIn).toHaveBeenCalledWith('claude-2');

    const reauthButtons = [...host.querySelectorAll<HTMLButtonElement>('.provider .reauth')];
    expect(reauthButtons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Update sign-in for Claude Code',
      'Update sign-in for Mistral Vibe',
    ]);
    reauthButtons[1]?.click();
    expect(facade.startSignIn).toHaveBeenCalledWith('vibe');

    facade.signIn.set({
      agent: 'vibe',
      phase: 'starting',
      url: null,
      needsCode: false,
      error: null,
    });
    fixture.detectChanges();
    expect(host.querySelector('.reauth[data-agent="vibe"]')).toBeNull();
  });

  it('shows the page to open and takes the code it gives', () => {
    const signedOut = { ...providers[1]!, id: 'claude', label: 'Claude Code', canSignIn: true };
    const { host, facade, fixture } = render([signedOut]);
    facade.signIn.set({
      agent: 'claude',
      phase: 'waiting',
      url: 'https://claude.com/cai/oauth/authorize',
      needsCode: true,
      error: "Login failed: That code wasn't accepted.",
    });
    fixture.detectChanges();
    const link = host.querySelector<HTMLAnchorElement>('.page-link');
    expect(link?.getAttribute('href')).toBe('https://claude.com/cai/oauth/authorize');
    expect(text(host.querySelector('.sign-in [role="alert"]'))).toBe(
      "Login failed: That code wasn't accepted.",
    );
    const field = host.querySelector<HTMLInputElement>('.code');
    expect(field?.labels?.[0]?.textContent).toContain('Paste the code');
    field!.value = 'code#state';
    host
      .querySelector<HTMLFormElement>('.code-row')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(facade.submitCode).toHaveBeenCalledWith('code#state');
    [...host.querySelectorAll<HTMLButtonElement>('.link')]
      .find((button) => button.textContent?.includes('Cancel'))
      ?.click();
    expect(facade.cancelSignIn).toHaveBeenCalled();
  });

  it.each([
    ['vibe', 'Mistral Vibe', 'https://console.mistral.ai/vibe/sign-in'],
    ['grok', 'Grok', 'https://accounts.x.ai/oauth2/device'],
  ])('displays the %s device code and offers Finish without a code field', (id, label, url) => {
    const provider: ProviderUsage = {
      id,
      label,
      state: 'signed-out',
      windows: [],
      message: 'Not signed in on the host',
      canSignIn: true,
    };
    const { host, facade, fixture } = render([provider]);
    facade.signIn.set({
      agent: id,
      phase: 'waiting',
      url,
      needsCode: false,
      userCode: 'ABCD-EFGH',
      error: null,
    });
    fixture.detectChanges();
    expect(host.querySelector('.code')).toBeNull();
    expect(text(host.querySelector('.sign-in'))).toContain(
      'Enter the code ABCD-EFGH on the sign-in page',
    );
    expect(text(host.querySelector('.done'))).toBe('Finish');
    expect(text(host.querySelector('.sign-in'))).toContain('Come back here once the page says');
    host.querySelector<HTMLButtonElement>('.done')?.click();
    expect(facade.confirmSignIn).toHaveBeenCalled();
    facade.signIn.set({
      agent: id,
      phase: 'finishing',
      url,
      needsCode: false,
      error: null,
    });
    fixture.detectChanges();
    expect(host.querySelector<HTMLButtonElement>('.done')?.disabled).toBe(true);
    expect(text(host.querySelector('.done'))).toBe('Checking…');
  });

  it('starts Antigravity Google sign-in and submits the pasted code', () => {
    const antigravity: ProviderUsage = {
      id: 'antigravity',
      label: 'Antigravity',
      state: 'signed-out',
      windows: [],
      message: 'Not signed in on the host',
      canSignIn: true,
    };
    const { host, facade, fixture } = render([antigravity]);
    const signInBtn = host.querySelector<HTMLButtonElement>(
      '[data-sign-in][data-agent="antigravity"]',
    );
    expect(text(signInBtn)).toBe('Sign in');
    signInBtn?.click();
    expect(facade.startSignIn).toHaveBeenCalledWith('antigravity');

    facade.signIn.set({
      agent: 'antigravity',
      phase: 'waiting',
      url: 'https://accounts.google.com/o/oauth2/auth?client_id=test',
      needsCode: true,
      error: null,
    });
    fixture.detectChanges();
    const field = host.querySelector<HTMLInputElement>('.code');
    expect(field).not.toBeNull();
    expect(host.querySelector<HTMLAnchorElement>('.page-link')?.getAttribute('href')).toBe(
      'https://accounts.google.com/o/oauth2/auth?client_id=test',
    );
    field!.value = '4/0AfrIepTestCode';
    host
      .querySelector<HTMLFormElement>('.code-row')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(facade.submitCode).toHaveBeenCalledWith('4/0AfrIepTestCode');
  });
});
