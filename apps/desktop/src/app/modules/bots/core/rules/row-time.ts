import { computed } from '@angular/core';
import { locale } from '@/core/i18n';

// Constructing a formatter for each visible message is expensive on every chat update.
const formats = computed(() => {
  const language = locale() === 'en' ? 'en-GB' : locale();
  return {
    time: new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }),
    date: new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' }),
  };
});

function sameDay(at: Date, now: Date): boolean {
  return (
    at.getFullYear() === now.getFullYear() &&
    at.getMonth() === now.getMonth() &&
    at.getDate() === now.getDate()
  );
}

export function rowTime(iso: string | null, now: Date): string {
  if (iso === null) {
    return '';
  }
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return '';
  }
  return (sameDay(at, now) ? formats().time : formats().date).format(at);
}

export function messageTime(iso: string, now: Date): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return '';
  }
  const hour = formats().time.format(at);
  return sameDay(at, now) ? hour : `${formats().date.format(at)}, ${hour}`;
}
