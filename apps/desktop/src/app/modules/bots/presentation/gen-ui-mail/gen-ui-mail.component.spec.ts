import { TestBed } from '@angular/core/testing';
import type { UiMail } from '@fauve/shared';
import { Subject, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MailOpenFacade } from '@/modules/bots/application/facades/mail-open.facade';
import { MailOpenStore } from '@/modules/bots/application/store/mail-open.store';
import { MailOpenUseCase } from '@/modules/bots/application/use-cases/mail-open.use-case';
import type { MailOpenOutcome } from '@/modules/bots/core/rules/mail-open';
import { GenUiMail } from './gen-ui-mail.component';

const mail: UiMail = {
  label: '📬 Open in my mail app',
  messageId: 'CAJ8x+Yq@mail.gmail.com',
  webUrl: 'https://mail.google.com/mail/u/0/#search/rfc822msgid%3ACAJ8x%2BYq%40mail.gmail.com',
  subject: 'Invoice overdue',
  from: 'Billing <billing@example.com>',
};

class FakeOpens {
  asked: UiMail[] = [];
  reply = new Subject<MailOpenOutcome>();
  open(given: UiMail): Observable<MailOpenOutcome> {
    this.asked.push(given);
    this.reply = new Subject<MailOpenOutcome>();
    return this.reply;
  }
}

afterEach(() => {
  TestBed.inject(MailOpenStore).clearAll?.();
  vi.restoreAllMocks();
  localStorage.removeItem('fauve.mailApp');
});

const iPhone =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

function render(given: UiMail) {
  const opens = new FakeOpens();
  TestBed.configureTestingModule({ imports: [GenUiMail] });
  TestBed.overrideComponent(GenUiMail, {
    set: { providers: [MailOpenFacade, { provide: MailOpenUseCase, useValue: opens }] },
  });
  const fixture = TestBed.createComponent(GenUiMail);
  fixture.componentRef.setInput('mail', given);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const button = host.querySelector('button') as HTMLButtonElement;
  return { fixture, host, button, opens };
}

describe('GenUiMail (ADR 0259)', () => {
  it('shows the email and opens it in one click, then says where', () => {
    const { fixture, host, button, opens } = render(mail);
    expect(host.textContent).toContain('Invoice overdue');
    expect(host.textContent).toContain('billing@example.com');
    expect(button.textContent?.trim()).toBe('📬 Open in my mail app');
    button.click();
    fixture.detectChanges();
    expect(opens.asked).toEqual([mail]);
    expect(button.textContent?.trim()).toBe('Opening…');
    expect(button.disabled).toBe(true);
    opens.reply.next('web_fallback');
    opens.reply.complete();
    fixture.detectChanges();
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Not found in your mail app',
    );
    expect(button.disabled).toBe(false);
  });

  it('says when the email did not open', () => {
    const { fixture, host, button, opens } = render(mail);
    button.click();
    opens.reply.error(new Error('failed'));
    fixture.detectChanges();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('did not open');
  });

  it('cannot open an email with no web link outside the desktop app', () => {
    const { host, button, opens } = render({ ...mail, webUrl: null });
    expect(button.disabled).toBe(true);
    button.click();
    expect(opens.asked).toEqual([]);
    expect(host.textContent).toContain('opens from the Fauve app on your computer');
  });

  it('opens an email with only its Message-ID on an iPhone, in Mail (ADR 0263)', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iPhone);
    localStorage.setItem('fauve.mailApp', 'apple-mail');
    const { button, opens } = render({ ...mail, webUrl: null });
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('title')).toBe('Open this email in Mail');
    button.click();
    expect(opens.asked).toEqual([{ ...mail, webUrl: null }]);
  });

  it('opens Outlook by default on an iPhone (ADR 0264)', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iPhone);
    const { button, opens } = render({ ...mail, webUrl: null });
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('title')).toBe('Open Outlook, then find this email by its subject');
    button.click();
    expect(opens.asked).toHaveLength(1);
  });

  it('keeps the web link only on an iPhone set to Web link (ADR 0264)', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iPhone);
    localStorage.setItem('fauve.mailApp', 'web');
    const { button } = render({ ...mail, webUrl: null });
    expect(button.disabled).toBe(true);
  });

  it('asks again on a second tap once the first one settled', () => {
    const { fixture, button, opens } = render(mail);
    button.click();
    opens.reply.next('not_in_mail');
    opens.reply.complete();
    fixture.detectChanges();
    button.click();
    expect(opens.asked).toHaveLength(2);
  });
});
