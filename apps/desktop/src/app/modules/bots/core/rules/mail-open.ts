import { translate } from '@/core/i18n';
import type { UiMail } from '@fauve/shared';
import { devicePlatformOf } from '@/connection/device-identity';
import type { MailApp } from '@/core/preferences';

export const mailOpenOutcomes = [
  'mail',
  'outlook',
  'outlook_app',
  'web',
  'web_fallback',
  'not_in_mail',
] as const;
export type MailOpenOutcome = (typeof mailOpenOutcomes)[number];

export function isMailOpenOutcome(value: unknown): value is MailOpenOutcome {
  return typeof value === 'string' && (mailOpenOutcomes as readonly string[]).includes(value);
}

export type MailOpenPlace = 'shell' | MailApp;

export function onIPhoneOrIPad(
  inShell: boolean,
  userAgent: string,
  maxTouchPoints: number,
): boolean {
  return !inShell && devicePlatformOf(userAgent, maxTouchPoints) === 'ios';
}

export function mailOpenPlace(
  inShell: boolean,
  userAgent: string,
  maxTouchPoints: number,
  app: MailApp,
): MailOpenPlace {
  if (inShell) {
    return 'shell';
  }
  return onIPhoneOrIPad(inShell, userAgent, maxTouchPoints) ? app : 'web';
}

export const outlookAppUrl = 'ms-outlook://';

export function mailOpenKey(mail: UiMail): string {
  return mail.messageId !== null ? `id:${mail.messageId}` : `url:${mail.webUrl ?? ''}`;
}

export function appleMailUrl(messageId: string): string {
  const id = messageId.trim().replace(/^</, '').replace(/>$/, '');
  return `message://%3C${encodeURIComponent(id).replace(/%40/g, '@')}%3E`;
}

export function canOpenMail(mail: UiMail, place: MailOpenPlace): boolean {
  return place === 'web' ? mail.webUrl !== null : mail.messageId !== null || mail.webUrl !== null;
}

export function mailOpenLine(outcome: MailOpenOutcome | null, failed: boolean): string | null {
  if (failed) {
    return translate('This email did not open.');
  }
  switch (outcome) {
    case 'mail':
      return translate('Opened in Mail.');
    case 'outlook':
      return translate('Opened in Outlook.');
    case 'outlook_app':
      return translate('Opened Outlook: find this email there by its subject.');
    case 'web':
      return translate('Opened its web link.');
    case 'web_fallback':
      return translate('Not found in your mail app: opened its web link.');
    case 'not_in_mail':
      return translate('Your mail app did not open: tap again to open its web link.');
    default:
      return null;
  }
}

export function mailOpenTitle(mail: UiMail, place: MailOpenPlace): string {
  if (!canOpenMail(mail, place)) {
    return translate('This email opens from the Fauve app on your computer, iPhone, or iPad');
  }
  if (place === 'shell') {
    return translate('Open this email in your default mail app');
  }
  if (place === 'apple-mail' && mail.messageId !== null) {
    return translate('Open this email in Mail');
  }
  if (place === 'outlook') {
    return translate('Open Outlook, then find this email by its subject');
  }
  return translate('Open this email’s web link');
}
