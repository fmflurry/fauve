import { translate } from '@/core/i18n';
import type { ProviderUsageWindow, ProviderUsageWindowId } from '@fauve/shared';

const windowLabels: Readonly<Record<ProviderUsageWindowId, string>> = {
  '5h': '5h',
  get week() {
    return translate('Week');
  },
  get month() {
    return translate('Month');
  },
};

export function windowLabel(id: ProviderUsageWindowId): string {
  return windowLabels[id];
}

export function percentLabel(window: ProviderUsageWindow): string {
  return `${Math.round(window.usedPercent)}%`;
}

export function resetLabel(window: ProviderUsageWindow, now: number): string {
  if (window.resetsAt === null) {
    return '';
  }
  const at = Date.parse(window.resetsAt);
  if (Number.isNaN(at)) {
    return '';
  }
  const remaining = at - now;
  if (remaining <= 0) {
    return 'resetting';
  }
  const minutes = Math.ceil(remaining / 60_000);
  if (minutes < 60) {
    return `in ${minutes}m`;
  }
  const hours = Math.ceil(minutes / 60);
  return hours < 48 ? `in ${hours}h` : `in ${Math.ceil(hours / 24)}d`;
}

export function meterLabel(
  providerLabel: string,
  window: ProviderUsageWindow,
  now: number,
): string {
  return `${providerLabel} ${windowLabel(window.id)}: ${valueLabel(window, now)}`;
}

export function valueLabel(window: ProviderUsageWindow, now: number): string {
  const reset = resetLabel(window, now);
  return `${percentLabel(window)} used${reset === '' ? '' : `, ${reset}`}`;
}
