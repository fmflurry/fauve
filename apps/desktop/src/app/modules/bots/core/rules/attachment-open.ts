import { translate } from '@/core/i18n';
export type OpenOutcome = 'opened' | 'refused' | 'failed';

export type OpenTarget = 'app' | 'tab';

export function outsideOpenLabel(target: OpenTarget, outcome: OpenOutcome | null): string {
  switch (outcome) {
    case 'refused':
      return translate('Can’t open');
    case 'failed':
      return translate('Open failed');
    default:
      return target === 'app' ? translate('Default app') : translate('New tab');
  }
}

export function outsideOpenTitle(target: OpenTarget, name: string): string {
  return target === 'app'
    ? translate('Open {0} in its default app', name)
    : translate('Open {0} in a new tab', name);
}

export function outsideOpenHint(outcome: OpenOutcome | null): string | null {
  switch (outcome) {
    case 'refused':
      return translate('A program or a script does not open from the chat. Download it to decide.');
    case 'failed':
      return translate('The file did not open. Try again, or download it.');
    default:
      return null;
  }
}

export function revealLabel(userAgent: string): string {
  if (/Macintosh|Mac OS X/.test(userAgent)) {
    return translate('Show in Finder');
  }
  if (/Windows/.test(userAgent)) {
    return translate('Show in Explorer');
  }
  return translate('Show in folder');
}
