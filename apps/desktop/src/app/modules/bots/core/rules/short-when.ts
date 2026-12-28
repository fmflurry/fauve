import { locale } from '@/core/i18n';
export function shortWhen(iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return '';
  }
  if (at.toDateString() === now.toDateString()) {
    return at.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  }
  const sameYear = at.getFullYear() === now.getFullYear();
  return at.toLocaleDateString(locale(), {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}
