import { translate } from '@/core/i18n';
import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager';
import { openUrl } from '@tauri-apps/plugin-opener';
import type { MailDevice } from '@fauve/shared';
import { isTauriRuntime } from '@/connection/gateway-connection';

export function copyText(text: string): Promise<void> {
  return isTauriRuntime() ? writeText(text) : navigator.clipboard.writeText(text);
}

export async function copyTextLater(text: Promise<string>): Promise<void> {
  if (isTauriRuntime()) {
    await writeText(await text);
    return;
  }
  if (typeof ClipboardItem === 'undefined' || typeof navigator.clipboard?.write !== 'function') {
    await navigator.clipboard.writeText(await text);
    return;
  }
  const blob = text.then((value) => new Blob([value], { type: 'text/plain' }));
  blob.catch(() => undefined);
  await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
}

export function readClipboardText(): Promise<string> {
  let read: Promise<unknown>;
  try {
    if (isTauriRuntime()) {
      read = readText();
    } else if (typeof navigator.clipboard?.readText === 'function') {
      read = navigator.clipboard.readText();
    } else {
      return Promise.reject(new Error(translate('The clipboard cannot be read here')));
    }
  } catch (error) {
    return Promise.reject(error);
  }
  return read.then((text) => (typeof text === 'string' ? text : ''));
}

export async function pasteText(): Promise<string> {
  const text = isTauriRuntime() ? await readText() : await navigator.clipboard.readText();
  return typeof text === 'string' ? text : '';
}

const appSchemes = /^(tel|mailto|message|ms-outlook):/i;

export async function openExternal(url: string): Promise<void> {
  if (isTauriRuntime()) {
    await openUrl(url);
  } else if (appSchemes.test(url)) {
    window.location.assign(url);
  } else {
    window.open(url, '_blank', 'noopener');
  }
}

export function mailDevice(): MailDevice {
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  return /Macintosh|Mac OS X|iPhone|iPad|iPod/.test(agent) ? 'apple' : 'other';
}
