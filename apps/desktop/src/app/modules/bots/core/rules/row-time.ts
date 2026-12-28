import { locale } from '@/core/i18n';
export function rowTime(iso: string | null, now: Date): string {
  if (iso === null) {
    return '';
  }
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return '';
  }
  if (at.toDateString() === now.toDateString()) {
    return at.toLocaleTimeString(locale() === 'en' ? 'en-GB' : locale(), {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return at.toLocaleDateString(locale() === 'en' ? 'en-GB' : locale(), {
    day: 'numeric',
    month: 'short',
  });
}

export function messageTime(iso: string, now: Date): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return '';
  }
  const hour = at.toLocaleTimeString(locale() === 'en' ? 'en-GB' : locale(), {
    hour: '2-digit',
    minute: '2-digit',
  });
  return at.toDateString() === now.toDateString() ? hour : `${rowTime(iso, now)}, ${hour}`;
}
