import { TestBed } from '@angular/core/testing';
import type { UiMail } from '@fauve/shared';
import { Subject, firstValueFrom, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MailOpenOutcome, MailOpenPlace } from '@/modules/bots/core/rules/mail-open';
import { Preferences } from '@/core/preferences';
import { MailOpenAdapter, mailAppWaitMs, pageLeftWithin } from './mail-open.adapter';

type ShellInvoke = (command: string, args: unknown) => Promise<unknown>;

type Seams = {
  open?: typeof window.open;
  navigate?: (url: string) => void;
  left?: boolean;
};

function adapterAt(place: MailOpenPlace, seams: Seams = {}): MailOpenAdapter {
  const adapter = TestBed.runInInjectionContext(() => new MailOpenAdapter());
  adapter.place = () => place;
  if (seams.open !== undefined) {
    adapter.openTab = seams.open;
  }
  adapter.navigate = seams.navigate ?? (() => undefined);
  adapter.leftPage = () => of(seams.left ?? false);
  adapter.notInMail = new Set<string>();
  return adapter;
}

function tauriShell(invoke: ShellInvoke): void {
  Object.assign(window, { __TAURI_INTERNALS__: { invoke } });
}

const mail: UiMail = {
  label: 'Open in my mail app',
  messageId: 'CAJ8x+Yq@mail.gmail.com',
  webUrl: 'https://mail.google.com/mail/u/0/#search/rfc822msgid%3ACAJ8x%2BYq%40mail.gmail.com',
  subject: 'Invoice',
  from: 'Billing <billing@example.com>',
};

const appleLink = 'message://%3CCAJ8x%2BYq@mail.gmail.com%3E';

describe('MailOpenAdapter (ADR 0259)', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    vi.useRealTimers();
  });

  it('asks the shell to open the email by Message-ID, with its link to fall back to', async () => {
    const invoke = vi.fn<ShellInvoke>(async () => 'outlook');
    tauriShell(invoke);
    const open = vi.fn<typeof window.open>(() => null);
    const navigate = vi.fn<(url: string) => void>();
    const adapter = adapterAt('shell', { open, navigate });
    expect(await firstValueFrom(adapter.open(mail))).toBe('outlook');
    const [command, args] = invoke.mock.calls[0] ?? [];
    expect(command).toBe('mail_open');
    expect(args).toEqual({
      request: {
        messageId: mail.messageId,
        webUrl: mail.webUrl,
        subject: 'Invoice',
        from: 'Billing <billing@example.com>',
      },
    });
    expect(open).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('leaves out what the button does not have, and fails on an answer it does not know', async () => {
    const invoke = vi.fn<ShellInvoke>(async () => 'compose');
    tauriShell(invoke);
    const adapter = adapterAt('shell');
    await expect(firstValueFrom(adapter.open({ ...mail, webUrl: null }))).rejects.toThrow();
    const [, args] = invoke.mock.calls[0] ?? [];
    expect(args).toEqual({
      request: { messageId: mail.messageId, subject: 'Invoice', from: mail.from },
    });
  });

  it('opens the web link in a new tab in a browser, never a mailto: window', async () => {
    const open = vi.fn<typeof window.open>(() => null);
    const navigate = vi.fn<(url: string) => void>();
    const adapter = adapterAt('web', { open, navigate });
    expect(await firstValueFrom(adapter.open(mail))).toBe('web');
    expect(open).toHaveBeenCalledWith(mail.webUrl, '_blank', 'noopener,noreferrer');
    await expect(firstValueFrom(adapter.open({ ...mail, webUrl: null }))).rejects.toThrow();
    expect(open).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('MailOpenAdapter on an iPhone or iPad (ADR 0263)', () => {
  it('goes to Apple Mail inside the tap, and says Mail when the page was left', async () => {
    const open = vi.fn<typeof window.open>(() => null);
    const navigate = vi.fn<(url: string) => void>();
    const adapter = adapterAt('apple-mail', { open, navigate, left: true });
    const outcome = adapter.open(mail);
    const seen: MailOpenOutcome[] = [];
    outcome.subscribe((value) => seen.push(value));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(appleLink);
    expect(seen).toEqual(['mail']);
    expect(open).not.toHaveBeenCalled();
    expect(navigate.mock.calls.flat().join(' ')).not.toContain('mailto:');
  });

  it('navigates before the wait starts, so the link opens inside the tap', () => {
    const order: string[] = [];
    const adapter = adapterAt('apple-mail', { navigate: () => order.push('navigate') });
    const waits = new Subject<boolean>();
    adapter.leftPage = (ms) => {
      order.push(`wait ${ms}`);
      return waits;
    };
    adapter.open(mail).subscribe();
    expect(order).toEqual(['navigate', `wait ${mailAppWaitMs}`]);
    expect(mailAppWaitMs).toBe(1500);
  });

  it('opens the web link when the page is still in view after the wait', async () => {
    const tab = { opener: 'app' } as unknown as Window;
    const open = vi.fn<typeof window.open>(() => tab);
    const adapter = adapterAt('apple-mail', { open, left: false });
    expect(await firstValueFrom(adapter.open(mail))).toBe('web_fallback');
    expect(open).toHaveBeenCalledWith(mail.webUrl, '_blank');
    expect(tab.opener).toBeNull();
  });

  it('says so when the late tab is blocked, and opens the web link on the next tap', async () => {
    const open = vi.fn<typeof window.open>(() => null);
    const navigate = vi.fn<(url: string) => void>();
    const adapter = adapterAt('apple-mail', { open, navigate, left: false });
    expect(await firstValueFrom(adapter.open(mail))).toBe('not_in_mail');
    expect(await firstValueFrom(adapter.open(mail))).toBe('web');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenLastCalledWith(mail.webUrl, '_blank', 'noopener,noreferrer');
  });

  it('fails when Mail did not open an email with no web link', async () => {
    const open = vi.fn<typeof window.open>(() => null);
    const adapter = adapterAt('apple-mail', { open, left: false });
    await expect(firstValueFrom(adapter.open({ ...mail, webUrl: null }))).rejects.toThrow();
    expect(open).not.toHaveBeenCalled();
  });

  it('opens the web link at once when there is no Message-ID', async () => {
    const open = vi.fn<typeof window.open>(() => null);
    const navigate = vi.fn<(url: string) => void>();
    const adapter = adapterAt('apple-mail', { open, navigate });
    expect(await firstValueFrom(adapter.open({ ...mail, messageId: null }))).toBe('web');
    expect(navigate).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(mail.webUrl, '_blank', 'noopener,noreferrer');
  });
});

describe('MailOpenAdapter with Outlook on an iPhone or iPad (ADR 0264)', () => {
  afterEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('opens the Outlook app inside the tap, and says Outlook when the page was left', () => {
    const open = vi.fn<typeof window.open>(() => null);
    const navigate = vi.fn<(url: string) => void>();
    const adapter = adapterAt('outlook', { open, navigate, left: true });
    const seen: MailOpenOutcome[] = [];
    adapter.open(mail).subscribe((value) => seen.push(value));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('ms-outlook://');
    expect(seen).toEqual(['outlook_app']);
    expect(open).not.toHaveBeenCalled();
    expect(navigate.mock.calls.flat().join(' ')).not.toContain('Invoice');
    expect(navigate.mock.calls.flat().join(' ')).not.toContain('CAJ8x');
  });

  it('opens Outlook for an email with only a web link too', async () => {
    const navigate = vi.fn<(url: string) => void>();
    const adapter = adapterAt('outlook', { navigate, left: true });
    expect(await firstValueFrom(adapter.open({ ...mail, messageId: null }))).toBe('outlook_app');
    expect(navigate).toHaveBeenCalledWith('ms-outlook://');
  });

  it('falls back to the web link when Outlook did not open', async () => {
    const tab = { opener: 'app' } as unknown as Window;
    const open = vi.fn<typeof window.open>(() => tab);
    const adapter = adapterAt('outlook', { open, left: false });
    expect(await firstValueFrom(adapter.open(mail))).toBe('web_fallback');
    expect(open).toHaveBeenCalledWith(mail.webUrl, '_blank');
    expect(tab.opener).toBeNull();
  });

  it('asks for a second tap when the late tab is blocked, then opens the web link at once', async () => {
    const open = vi.fn<typeof window.open>(() => null);
    const navigate = vi.fn<(url: string) => void>();
    const adapter = adapterAt('outlook', { open, navigate, left: false });
    expect(await firstValueFrom(adapter.open(mail))).toBe('not_in_mail');
    expect(await firstValueFrom(adapter.open(mail))).toBe('web');
    expect(navigate).toHaveBeenCalledTimes(1);
    adapter.place = () => 'apple-mail';
    adapter.open(mail).subscribe();
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it('fails when Outlook did not open an email with no web link', async () => {
    const adapter = adapterAt('outlook', { left: false });
    await expect(firstValueFrom(adapter.open({ ...mail, webUrl: null }))).rejects.toThrow();
  });

  it("reads this device's mail app from the preferences", () => {
    const ua = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15',
      );
    const adapter = TestBed.runInInjectionContext(() => new MailOpenAdapter());
    const preferences = TestBed.inject(Preferences);
    expect(preferences.mailApp()).toBe('outlook');
    expect(adapter.place()).toBe('outlook');
    preferences.mailApp.set('apple-mail');
    expect(adapter.place()).toBe('apple-mail');
    preferences.mailApp.set('web');
    expect(adapter.place()).toBe('web');
    ua.mockRestore();
  });
});

describe('pageLeftWithin', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('answers false when the page stays in view for the whole wait', async () => {
    vi.useFakeTimers();
    const seen: boolean[] = [];
    pageLeftWithin(1500).subscribe((left) => seen.push(left));
    vi.advanceTimersByTime(1499);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual([false]);
  });

  it('answers true when the page was hidden during the wait, even if shown again', () => {
    vi.useFakeTimers();
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const seen: boolean[] = [];
    pageLeftWithin(1500).subscribe((left) => seen.push(left));
    document.dispatchEvent(new Event('visibilitychange'));
    state.mockReturnValue('visible');
    vi.advanceTimersByTime(1500);
    expect(seen).toEqual([true]);
  });

  it('stops listening when unsubscribed', () => {
    vi.useFakeTimers();
    const remove = vi.spyOn(document, 'removeEventListener');
    const seen: boolean[] = [];
    pageLeftWithin(1500)
      .subscribe((left) => seen.push(left))
      .unsubscribe();
    vi.advanceTimersByTime(2000);
    expect(seen).toEqual([]);
    expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });
});
