import { locale, translate } from '@/core/i18n';
import type { ProviderUsage, ProviderUsageWindow, ProviderUsageWindowId } from '@fauve/shared';

export function windowLabel(id: ProviderUsageWindowId): string {
  if (id === '5h') return translate('5h');
  return id === 'week' ? translate('Week') : translate('Month');
}

export function percentLabel(window: ProviderUsageWindow, remaining = false): string {
  const used = Math.round(window.usedPercent * 10) / 10;
  return new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 1 }).format(
    (remaining ? 100 - used : used) / 100,
  );
}

export function resetLabel(window: ProviderUsageWindow, now: number): string {
  if (window.resetsAt === null) return '';
  const remaining = Date.parse(window.resetsAt) - now;
  if (Number.isNaN(remaining)) return '';
  if (remaining <= 0) return translate('Resetting…');
  const minutes = Math.ceil(remaining / 60_000);
  const time = new Intl.RelativeTimeFormat(locale(), { style: 'short' });
  const when =
    minutes < 60
      ? time.format(minutes, 'minute')
      : minutes < 48 * 60
        ? time.format(Math.round(minutes / 60), 'hour')
        : time.format(Math.round(minutes / 1440), 'day');
  return translate('Resets {0}', when);
}

export function meterLabels(window: ProviderUsageWindow, now: number) {
  const used = translate('{0} used', percentLabel(window));
  const left = translate('{0} left', percentLabel(window, true));
  const reset = resetLabel(window, now);
  const date = window.resetsAt ? new Date(window.resetsAt) : null;
  const resetAt =
    date && !Number.isNaN(date.getTime())
      ? date.toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })
      : null;
  return { used, left, reset, resetAt, valueText: [used, left, reset].filter(Boolean).join(', ') };
}

export function providerMessage(provider: ProviderUsage): string | null {
  switch (provider.message) {
    case 'Not signed in on the host':
      return translate('Not signed in on the host');
    case 'Not installed on the host':
      return translate('Not installed');
    case 'No limit reported':
    case 'Signed in on the host; no usage is reported':
      return translate('Signed in. No quota reported.');
    case 'Signed in on the host; its usage could not be read':
    case 'Usage could not be read':
      return translate('Could not read provider usage');
    case 'Sign in to OpenCode Go on the host':
      return translate('Sign in to {0} on the host', 'OpenCode Go');
    case 'No OpenCode Go subscription':
      return translate('No OpenCode Go subscription');
    case 'Claude Code sign-in expired':
    case 'Codex sign-in expired':
    case 'OpenCode refused the host credential; sign in again':
      return translate('Sign in again to see your quota.');
    case 'Shows again once Claude Code renews its token on its next turn':
      return translate('Usage will return after the next Claude Code turn.');
    default:
      return provider.message ?? (provider.state === 'ok' ? null : translate('Unavailable'));
  }
}
