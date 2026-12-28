import { translate } from '@/core/i18n';
import { browserTabTitleMaxLength } from '@fauve/shared';

const unsafe = /[\p{Cc}\u200B\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069\uFEFF]/gu;

function clean(text: string): string {
  return text.replace(unsafe, '').trim().replace(/\s+/g, ' ').slice(0, browserTabTitleMaxLength);
}

export function tabLabel(tab: { readonly title: string; readonly url: string }): string {
  const title = clean(tab.title);
  if (title.length > 0) {
    return title;
  }
  const address = tab.url.trim();
  if (address.length === 0) {
    return translate('New tab');
  }
  try {
    const host = clean(new URL(address).hostname.replace(/^www\./, ''));
    return host.length > 0 ? host : translate('New tab');
  } catch {
    return translate('New tab');
  }
}
