import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import type { ConnectorList, ConnectorView, Office365SignIn } from '@fauve/shared';
import { of, throwError, type Observable } from 'rxjs';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { EditContextUseCase } from '@/modules/bots/application/use-cases/edit-context.use-case';
import { ContextEditPort } from '@/modules/bots/core/ports/context-edit.port';
import { ConnectorsCard } from '@/modules/bots/presentation/connectors-card/connectors-card.component';

const signedIn = (account: string): Office365SignIn => ({
  state: 'signed-in',
  account,
  verificationUrl: null,
  userCode: null,
  message: null,
  checkedAt: '2026-11-16T10:00:00.000Z',
});

const pendingSignIn: Office365SignIn = {
  state: 'pending',
  account: null,
  verificationUrl: 'https://login.microsoft.com/device',
  userCode: 'GUF8SQ3N7',
  message: null,
  checkedAt: '2026-11-16T10:00:00.000Z',
};

const signedOut: Office365SignIn = {
  state: 'signed-out',
  account: null,
  verificationUrl: null,
  userCode: null,
  message: 'Login failed: No valid token found',
  checkedAt: '2026-11-16T10:00:00.000Z',
};

function connector(overrides: Partial<ConnectorView> & Pick<ConnectorView, 'id'>): ConnectorView {
  return {
    name: overrides.id === 'office365' ? 'Microsoft 365' : 'Apple apps',
    summary: 'Shared by every golem. It asks before each tool.',
    serverName: overrides.id,
    enabled: false,
    available: true,
    unavailable: null,
    hostOnly: overrides.id === 'apple-apps',
    signIn: null,
    ...overrides,
  };
}

describe('ConnectorsCard', () => {
  const calls: string[] = [];
  let list: ConnectorList;
  let hostDevice = true;
  let refuseConnector = false;

  function answer(): Observable<ConnectorList> {
    return of(structuredClone(list));
  }

  beforeEach(() => {
    calls.length = 0;
    hostDevice = true;
    refuseConnector = false;
    list = {
      hostDevice: true,
      connectors: [
        connector({ id: 'apple-apps' }),
        connector({ id: 'office365', signIn: signedOut }),
      ],
    };
    const port: Partial<ContextEditPort> = {
      connectors: () => {
        calls.push('load');
        return of({ ...structuredClone(list), hostDevice });
      },
      setConnector: (id, enabled) => {
        calls.push(`set:${id}:${String(enabled)}`);
        if (refuseConnector) {
          return throwError(() => new Error('limit'));
        }
        list = {
          ...list,
          connectors: list.connectors.map((entry) =>
            entry.id === id ? { ...entry, enabled } : entry,
          ),
        };
        return answer();
      },
      startOffice365SignIn: () => {
        calls.push('start');
        list = {
          ...list,
          connectors: list.connectors.map((entry) =>
            entry.id === 'office365' ? { ...entry, signIn: pendingSignIn } : entry,
          ),
        };
        return answer();
      },
      checkOffice365SignIn: () => {
        calls.push('check');
        list = {
          ...list,
          connectors: list.connectors.map((entry) =>
            entry.id === 'office365'
              ? { ...entry, signIn: signedIn('camille@contoso.com') }
              : entry,
          ),
        };
        return answer();
      },
      signOutOffice365: () => {
        calls.push('signout');
        list = {
          ...list,
          connectors: list.connectors.map((entry) =>
            entry.id === 'office365' ? { ...entry, signIn: signedOut } : entry,
          ),
        };
        return answer();
      },
      appleAppsStatus: () =>
        of({
          connected: list.connectors[0]?.enabled === true,
          macHost: true,
          hostDevice,
          access: null,
          lastCheckedAt: null,
        }),
      connectAppleApps: () => of(undefined),
      appleAppsAccess: () => of({ apps: [] }),
    };
    TestBed.configureTestingModule({
      providers: [
        ContextEditFacade,
        EditContextUseCase,
        { provide: ContextEditPort, useValue: port },
        {
          provide: BotsFacade,
          useValue: { refreshContext: () => undefined, bots: signal([]) },
        },
      ],
    });
  });

  function render(): { host: HTMLElement; refresh: () => void } {
    const fixture = TestBed.createComponent(ConnectorsCard);
    fixture.detectChanges();
    return {
      host: fixture.nativeElement as HTMLElement,
      refresh: () => fixture.detectChanges(),
    };
  }

  function row(host: HTMLElement, id: string): HTMLElement | null {
    return host.querySelector(`[data-connector="${id}"]`);
  }

  function button(host: HTMLElement, label: string): HTMLButtonElement | undefined {
    return [...host.querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === label,
    );
  }

  it('lists every connector and saves the switch as a server-wide server', () => {
    const { host, refresh } = render();
    expect(host.querySelector('[data-connectors]')).not.toBeNull();
    expect(row(host, 'apple-apps')?.textContent).toContain('Apple apps');
    expect(row(host, 'office365')?.textContent).toContain('Microsoft 365');
    expect(row(host, 'office365')?.textContent).toContain('Off');

    const toggle = row(host, 'office365')?.querySelector<HTMLInputElement>('input[role="switch"]');
    toggle!.checked = true;
    toggle!.dispatchEvent(new Event('change'));
    refresh();
    expect(calls).toContain('set:office365:true');
    expect(row(host, 'office365')?.textContent).toContain('On');
  });

  it('finds a connector by app in the marketplace', () => {
    const fixture = TestBed.createComponent(ConnectorsCard);
    const host = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('query', 'reminders');
    fixture.detectChanges();
    expect(row(host, 'apple-apps')).not.toBeNull();
    expect(row(host, 'office365')).toBeNull();
    fixture.componentRef.setInput('query', 'onedrive microsoft');
    fixture.detectChanges();
    expect(row(host, 'office365')).not.toBeNull();
    expect(row(host, 'apple-apps')).toBeNull();
    fixture.componentRef.setInput('query', 'no such service');
    fixture.detectChanges();
    expect(host.textContent).toContain('No matching connectors.');
  });

  it('explains that signing in does not turn on sharing', () => {
    const { host, refresh } = render();
    button(host, 'Check sign-in')?.click();
    refresh();
    expect(host.textContent).toContain('Turn on Microsoft 365');
    expect(row(host, 'office365')?.querySelector<HTMLInputElement>('input')?.checked).toBe(false);
    expect(calls).not.toContain('set:office365:true');
  });

  it('puts the switch back and says why when the gateway refuses it', () => {
    refuseConnector = true;
    const { host, refresh } = render();
    const toggle = row(host, 'office365')?.querySelector<HTMLInputElement>('input[role="switch"]');
    toggle!.checked = true;
    toggle!.dispatchEvent(new Event('change'));
    refresh();
    expect(host.textContent).toContain('limit');
    expect(toggle!.checked).toBe(false);
    expect(toggle!.disabled).toBe(false);
  });

  it('shows the device code the host must enter', () => {
    const { host, refresh } = render();
    button(host, 'Sign in to Microsoft 365')?.click();
    refresh();
    const text = () => host.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(calls).toContain('start');
    expect(text()).toContain('Waiting for the Microsoft sign-in');
    expect(text()).toContain('https://login.microsoft.com/device');
    expect(text()).toContain('GUF8SQ3N7');
    expect(button(host, 'Sign in to Microsoft 365')).toBeUndefined();
    expect(button(host, 'Check sign-in')).toBeUndefined();
    expect(text()).toContain('login.microsoft.com');
  });

  it('reads the list again by itself while the sign-in waits', () => {
    vi.useFakeTimers();
    try {
      const { host, refresh } = render();
      button(host, 'Sign in to Microsoft 365')?.click();
      refresh();
      expect(host.textContent).toContain('Waiting for the Microsoft sign-in');
      list = {
        ...list,
        connectors: list.connectors.map((entry) =>
          entry.id === 'office365' ? { ...entry, signIn: signedIn('camille@contoso.com') } : entry,
        ),
      };
      vi.advanceTimersByTime(3_000);
      refresh();
      expect(host.textContent).toContain('Signed in as camille@contoso.com.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops reading the list once the sign-in no longer waits', () => {
    vi.useFakeTimers();
    try {
      const { host, refresh } = render();
      button(host, 'Sign in to Microsoft 365')?.click();
      refresh();
      const loads = (): number => calls.filter((call) => call === 'load').length;
      list = {
        ...list,
        connectors: list.connectors.map((entry) =>
          entry.id === 'office365' ? { ...entry, signIn: signedIn('camille@contoso.com') } : entry,
        ),
      };
      vi.advanceTimersByTime(3_000);
      refresh();
      expect(host.textContent).toContain('Signed in as camille@contoso.com.');
      const settled = loads();
      vi.advanceTimersByTime(9_000);
      refresh();
      expect(loads()).toBe(settled);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows who is signed in and signs out again', () => {
    list = {
      ...list,
      connectors: list.connectors.map((entry) =>
        entry.id === 'office365'
          ? { ...entry, enabled: true, signIn: signedIn('f@contoso.com') }
          : entry,
      ),
    };
    const { host, refresh } = render();
    expect(host.textContent).toContain('Signed in as f@contoso.com.');
    button(host, 'Sign out')?.click();
    refresh();
    expect(calls).toContain('signout');
    expect(host.textContent).toContain('Login failed: No valid token found');
  });

  it('keeps Apple apps and the sign-in on the host, and says so on a phone', () => {
    hostDevice = false;
    const { host } = render();
    const appleToggle = row(host, 'apple-apps')?.querySelector<HTMLInputElement>(
      'input[role="switch"]',
    );
    expect(appleToggle?.disabled).toBe(true);
    expect(row(host, 'apple-apps')?.textContent).toContain('Open Fauve on the host');
    expect(row(host, 'office365')?.textContent).toContain('Open Fauve on the host to sign in');
    expect(button(host, 'Sign in to Microsoft 365')).toBeUndefined();
  });

  it('hides the device code and permission requests on a paired device', () => {
    hostDevice = false;
    list.connectors = [
      connector({ id: 'apple-apps', enabled: true }),
      connector({ id: 'office365', signIn: pendingSignIn }),
    ];
    const { host } = render();
    expect(host.textContent).toContain('Open Fauve on the host Mac');
    expect(host.textContent).not.toContain('GUF8SQ3N7');
    expect(host.textContent).not.toContain('login.microsoft.com');
    expect(button(host, 'Ask macOS for access')).toBeUndefined();
  });

  it('says there is no Apple apps connector off a Mac', () => {
    list = {
      ...list,
      connectors: [
        connector({
          id: 'apple-apps',
          available: false,
          unavailable: 'This server does not run on a Mac, so there are no Apple apps to connect.',
        }),
        list.connectors[1]!,
      ],
    };
    const { host } = render();
    expect(row(host, 'apple-apps')?.textContent).toContain('does not run on a Mac');
    expect(
      row(host, 'apple-apps')?.querySelector<HTMLInputElement>('input[role="switch"]')?.disabled,
    ).toBe(true);
  });

  it('puts the Apple apps card in its row once Apple apps is on', () => {
    list = {
      ...list,
      connectors: [{ ...list.connectors[0]!, enabled: true }, list.connectors[1]!],
    };
    const { host } = render();
    expect(row(host, 'apple-apps')?.querySelector('fauve-apple-apps-card')).not.toBeNull();
    expect(row(host, 'office365')?.querySelector('fauve-apple-apps-card')).toBeNull();
  });
});
