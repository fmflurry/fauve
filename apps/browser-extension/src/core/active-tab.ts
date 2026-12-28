import { presenceUrl } from '@fauve/shared';
import type { CapturedPage } from './captured-page';
import { capturePage, readTabFrame } from './page-capture';

export type ActiveTab = { readonly id: number; readonly url: string; readonly title: string };

export async function activeTab(): Promise<ActiveTab | null> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id === undefined || tab.id < 0 || (tab.url ?? '').length === 0) {
    return null;
  }
  return { id: tab.id, url: tab.url ?? '', title: tab.title ?? '' };
}

export function attachedAddress(url: string): string {
  const web = presenceUrl(url);
  return web.length > 0 ? web : (url.split(/[?#]/, 1)[0] ?? '');
}

export async function captureActiveTab(): Promise<CapturedPage | null> {
  const tab = await activeTab();
  if (tab === null) {
    return null;
  }
  return capturePage({ ...tab, url: attachedAddress(tab.url) }, undefined, () =>
    readTabFrame(tab.id),
  );
}
