import { translate } from '@/core/i18n';
import { Injectable, inject } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import type { UiMail } from '@fauve/shared';
import { Observable, defer, from, map, of } from 'rxjs';
import { isTauriRuntime } from '@/connection/gateway-connection';
import { Preferences } from '@/core/preferences';
import { MailOpenPort } from '@/modules/bots/core/ports/mail-open.port';
import {
  appleMailUrl,
  isMailOpenOutcome,
  mailOpenKey,
  mailOpenPlace,
  outlookAppUrl,
  type MailOpenOutcome,
  type MailOpenPlace,
} from '@/modules/bots/core/rules/mail-open';

const notInMailOnThisPage = new Set<string>();

export const mailAppWaitMs = 1500;

@Injectable()
export class MailOpenAdapter extends MailOpenPort {
  private readonly preferences = inject(Preferences);

  place: () => MailOpenPlace = () =>
    mailOpenPlace(
      isTauriRuntime(),
      typeof navigator === 'undefined' ? '' : navigator.userAgent,
      typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints,
      this.preferences.mailApp(),
    );
  openTab: typeof window.open = (...args) => window.open(...args);
  navigate: (url: string) => void = (url) => {
    window.location.href = url;
  };
  leftPage: (waitMs: number) => Observable<boolean> = pageLeftWithin;
  notInMail: Set<string> = notInMailOnThisPage;

  open(mail: UiMail): Observable<MailOpenOutcome> {
    return defer(() => {
      const place = this.place();
      switch (place) {
        case 'shell':
          return this.openInShell(mail);
        case 'apple-mail':
        case 'outlook':
          return this.openInApp(mail, place);
        default:
          return this.openWebLink(mail);
      }
    });
  }

  private openInShell(mail: UiMail): Observable<MailOpenOutcome> {
    const request: Record<string, string> = { subject: mail.subject, from: mail.from };
    if (mail.messageId !== null) {
      request['messageId'] = mail.messageId;
    }
    if (mail.webUrl !== null) {
      request['webUrl'] = mail.webUrl;
    }
    return from(invoke<unknown>('mail_open', { request })).pipe(
      map((answer) => {
        if (!isMailOpenOutcome(answer)) {
          throw new Error('failed');
        }
        return answer;
      }),
    );
  }

  private openInApp(mail: UiMail, app: 'apple-mail' | 'outlook'): Observable<MailOpenOutcome> {
    const key = `${app}:${mailOpenKey(mail)}`;
    const link =
      app === 'outlook'
        ? outlookAppUrl
        : mail.messageId !== null
          ? appleMailUrl(mail.messageId)
          : null;
    if (link === null || this.notInMail.has(key)) {
      return this.openWebLink(mail);
    }
    this.navigate(link);
    return this.leftPage(mailAppWaitMs).pipe(
      map((left): MailOpenOutcome => {
        if (left) {
          return app === 'outlook' ? 'outlook_app' : 'mail';
        }
        if (mail.webUrl === null) {
          throw new Error(translate('The mail app did not open this email'));
        }
        const tab = this.openTab(mail.webUrl, '_blank');
        if (tab === null) {
          this.notInMail.add(key);
          return 'not_in_mail';
        }
        tab.opener = null;
        return 'web_fallback';
      }),
    );
  }

  private openWebLink(mail: UiMail): Observable<MailOpenOutcome> {
    if (mail.webUrl === null) {
      throw new Error(translate('This email has no web link'));
    }
    this.openTab(mail.webUrl, '_blank', 'noopener,noreferrer');
    return of('web');
  }
}

export function pageLeftWithin(waitMs: number): Observable<boolean> {
  return new Observable<boolean>((subscriber) => {
    let left = false;
    const onHidden = (): void => {
      if (document.visibilityState === 'hidden') {
        left = true;
      }
    };
    const onPageHide = (): void => {
      left = true;
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    const timer = setTimeout(() => {
      subscriber.next(left || document.visibilityState === 'hidden');
      subscriber.complete();
    }, waitMs);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
    };
  });
}
