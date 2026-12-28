import type { UiMail } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  appleMailUrl,
  canOpenMail,
  isMailOpenOutcome,
  mailOpenKey,
  mailOpenLine,
  mailOpenPlace,
  mailOpenTitle,
  onIPhoneOrIPad,
  outlookAppUrl,
} from './mail-open';

const iPhone =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const iPadDesktop =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const android =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

const both: UiMail = {
  label: 'Open in my mail app',
  messageId: 'a@b.example',
  webUrl: 'https://mail.google.com/mail/u/0/#inbox/1',
  subject: 'Invoice',
  from: 'billing@example.com',
};
const idOnly: UiMail = { ...both, webUrl: null };
const urlOnly: UiMail = { ...both, messageId: null };

describe('mail open rules (ADR 0259)', () => {
  it('reads only the shell outcomes it knows', () => {
    for (const outcome of [
      'mail',
      'outlook',
      'outlook_app',
      'web',
      'web_fallback',
      'not_in_mail',
    ]) {
      expect(isMailOpenOutcome(outcome)).toBe(true);
    }
    expect(isMailOpenOutcome('compose')).toBe(false);
    expect(isMailOpenOutcome(1)).toBe(false);
  });

  it('keys a button by its Message-ID, else its link', () => {
    expect(mailOpenKey(both)).toBe('id:a@b.example');
    expect(mailOpenKey(urlOnly)).toBe('url:https://mail.google.com/mail/u/0/#inbox/1');
  });

  it('tells the shell, an iPhone or iPad, and any other browser apart (ADR 0263)', () => {
    expect(mailOpenPlace(true, iPhone, 5, 'apple-mail')).toBe('shell');
    expect(mailOpenPlace(true, iPadDesktop, 0, 'outlook')).toBe('shell');
    expect(mailOpenPlace(false, iPhone, 5, 'apple-mail')).toBe('apple-mail');
    expect(
      mailOpenPlace(false, 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)', 5, 'apple-mail'),
    ).toBe('apple-mail');
    expect(mailOpenPlace(false, iPadDesktop, 5, 'apple-mail')).toBe('apple-mail');
    expect(mailOpenPlace(false, iPadDesktop, 0, 'apple-mail')).toBe('web');
    expect(mailOpenPlace(false, android, 5, 'apple-mail')).toBe('web');
  });

  it("follows the device's mail app only on an iPhone or iPad (ADR 0264)", () => {
    expect(mailOpenPlace(false, iPhone, 5, 'outlook')).toBe('outlook');
    expect(mailOpenPlace(false, iPhone, 5, 'web')).toBe('web');
    expect(mailOpenPlace(false, iPadDesktop, 5, 'outlook')).toBe('outlook');
    expect(mailOpenPlace(false, android, 5, 'outlook')).toBe('web');
    expect(mailOpenPlace(false, iPadDesktop, 0, 'outlook')).toBe('web');
    expect(onIPhoneOrIPad(false, iPhone, 5)).toBe(true);
    expect(onIPhoneOrIPad(false, iPadDesktop, 5)).toBe(true);
    expect(onIPhoneOrIPad(true, iPhone, 5)).toBe(false);
    expect(onIPhoneOrIPad(false, iPadDesktop, 0)).toBe(false);
    expect(onIPhoneOrIPad(false, android, 5)).toBe(false);
    expect(outlookAppUrl).toBe('ms-outlook://');
  });

  it('opens by id in the shell and on an iPhone or iPad, and by link anywhere', () => {
    expect(canOpenMail(idOnly, 'shell')).toBe(true);
    expect(canOpenMail(idOnly, 'apple-mail')).toBe(true);
    expect(canOpenMail(urlOnly, 'apple-mail')).toBe(true);
    expect(canOpenMail(idOnly, 'outlook')).toBe(true);
    expect(canOpenMail(urlOnly, 'outlook')).toBe(true);
    expect(canOpenMail(idOnly, 'web')).toBe(false);
    expect(canOpenMail(urlOnly, 'web')).toBe(true);
    expect(mailOpenTitle(idOnly, 'web')).toContain('on your computer, iPhone, or iPad');
    expect(mailOpenTitle(both, 'shell')).toContain('default mail app');
    expect(mailOpenTitle(both, 'apple-mail')).toBe('Open this email in Mail');
    expect(mailOpenTitle(idOnly, 'apple-mail')).toBe('Open this email in Mail');
    expect(mailOpenTitle(urlOnly, 'apple-mail')).toContain('web link');
    expect(mailOpenTitle(both, 'outlook')).toBe(
      'Open Outlook, then find this email by its subject',
    );
    expect(mailOpenTitle(idOnly, 'outlook')).toContain('Outlook');
    expect(mailOpenTitle(both, 'web')).toContain('web link');
  });

  it("builds Apple Mail's message:// link from the bare id, percent-encoded", () => {
    expect(appleMailUrl('CAJ8x+Yq@mail.gmail.com')).toBe(
      'message://%3CCAJ8x%2BYq@mail.gmail.com%3E',
    );
    expect(appleMailUrl('<a/b=c@[10.0.0.1]>')).toBe('message://%3Ca%2Fb%3Dc@%5B10.0.0.1%5D%3E');
    expect(appleMailUrl('x@y.example')).not.toContain('mailto');
  });

  it('words each outcome', () => {
    expect(mailOpenLine(null, false)).toBeNull();
    expect(mailOpenLine('mail', false)).toBe('Opened in Mail.');
    expect(mailOpenLine('outlook', false)).toBe('Opened in Outlook.');
    expect(mailOpenLine('web', false)).toBe('Opened its web link.');
    expect(mailOpenLine('web_fallback', false)).toContain('Not found');
    expect(mailOpenLine('not_in_mail', false)).toBe(
      'Your mail app did not open: tap again to open its web link.',
    );
    expect(mailOpenLine('outlook_app', false)).toBe(
      'Opened Outlook: find this email there by its subject.',
    );
    expect(mailOpenLine('mail', true)).toBe('This email did not open.');
  });
});
