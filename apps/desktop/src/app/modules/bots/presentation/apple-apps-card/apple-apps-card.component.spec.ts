import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { MacAutomationAccess } from '@fauve/shared';
import { of } from 'rxjs';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { EditContextUseCase } from '@/modules/bots/application/use-cases/edit-context.use-case';
import { ContextEditPort } from '@/modules/bots/core/ports/context-edit.port';
import { AppleAppsCard } from '@/modules/bots/presentation/apple-apps-card/apple-apps-card.component';

describe('AppleAppsCard', () => {
  const calls: string[] = [];
  let macHost = true;
  let hostDevice = true;
  let connected = false;
  let access: MacAutomationAccess['apps'] | null = null;

  beforeEach(() => {
    calls.length = 0;
    macHost = true;
    hostDevice = true;
    connected = false;
    access = null;
    const port: Partial<ContextEditPort> = {
      appleAppsStatus: () => {
        calls.push('status');
        return of({
          connected,
          macHost,
          hostDevice,
          access: access === null ? null : { apps: access },
          lastCheckedAt: access === null ? null : '2026-11-14T10:00:00.000Z',
        });
      },
      connectAppleApps: () => {
        calls.push('connect');
        connected = true;
        return of(undefined);
      },
      appleAppsAccess: () => {
        calls.push('ask');
        access = [
          { app: 'Calendar', access: 'granted' as const },
          { app: 'Messages', access: 'denied' as const },
        ];
        return of({ apps: access });
      },
      connectors: () => of({ hostDevice: true, connectors: [] }),
    };
    TestBed.configureTestingModule({
      providers: [
        ContextEditFacade,
        EditContextUseCase,
        { provide: ContextEditPort, useValue: port },
        {
          provide: BotsFacade,
          useValue: {
            refreshContext: () => undefined,
            bots: signal([]),
          },
        },
      ],
    });
  });

  function render(): { host: HTMLElement; refresh: () => void } {
    const fixture = TestBed.createComponent(AppleAppsCard);
    fixture.detectChanges();
    return {
      host: fixture.nativeElement as HTMLElement,
      refresh: () => fixture.detectChanges(),
    };
  }

  function button(host: HTMLElement, label: string): HTMLButtonElement | undefined {
    return [...host.querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === label,
    );
  }

  it('connects on the host, then shows each app and the count', () => {
    const { host, refresh } = render();
    expect(host.textContent).toContain('Not connected');
    button(host, 'Connect Apple apps')?.click();
    refresh();
    const text = host.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(calls).toContain('connect');
    expect(calls).toContain('ask');
    expect(button(host, 'Ask macOS for access')).toBeDefined();
    expect(host.querySelector('[data-access="granted"]')?.textContent).toMatch(
      /Calendar\s*Allowed/,
    );
    expect(host.querySelector('[data-access="denied"]')?.textContent).toMatch(/Messages\s*Refused/);
    expect(text).toContain('1 of 2 apps allowed');
    expect(button(host, 'Open Automation settings')).toBeDefined();
    expect(text).toContain('Last checked');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Automation');
  });

  it('distinguishes unanswered apps from a refusal and offers a retry', () => {
    connected = true;
    access = [
      { app: 'Mail', access: 'granted' },
      { app: 'Reminders', access: 'failed' },
    ];
    const { host } = render();
    expect(host.querySelector('[data-access="failed"]')?.textContent).toMatch(
      /Reminders\s*No answer/,
    );
    expect(host.textContent).toContain('No answer for Reminders');
    expect(button(host, 'Ask macOS for access')?.disabled).toBe(false);
    expect(button(host, 'Open Automation settings')).toBeUndefined();
    expect(host.querySelector('details')?.textContent).toContain('every file on that Mac');
  });

  it('shows saved permissions on a phone without host controls or a request', () => {
    connected = true;
    hostDevice = false;
    access = [{ app: 'Mail', access: 'granted' }];
    const { host } = render();
    expect(host.querySelector('button')).toBeNull();
    expect(host.querySelector('[data-access="granted"]')?.textContent).toMatch(/Mail\s*Allowed/);
    expect(calls).toEqual(['status']);
  });

  it('says there is nothing to connect when the gateway is not on a Mac', () => {
    macHost = false;
    const { host } = render();
    expect(host.textContent).toContain('does not run on a Mac');
    expect(button(host, 'Connect Apple apps')).toBeUndefined();
    expect(calls).toEqual(['status']);
  });
});
