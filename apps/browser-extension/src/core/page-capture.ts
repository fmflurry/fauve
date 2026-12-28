import {
  maxCapturedText,
  maxCapturedTitle,
  maxCapturedUrl,
  type CapturedPage,
} from './captured-page';

export type PageRead = { readonly selection: string; readonly text: string };

export type ReadPage = () => Promise<PageRead | null>;

const restrictedPrefixes = [
  'chrome://',
  'chrome-extension://',
  'chrome-untrusted://',
  'chrome-search://',
  'devtools://',
  'edge://',
  'about:',
  'view-source:',
  'data:',
  'file://',
  'https://chrome.google.com/webstore',
  'https://chromewebstore.google.com',
];

export function isRestrictedUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return lower.length === 0 || restrictedPrefixes.some((prefix) => lower.startsWith(prefix));
}

export function extractPage(max: number): PageRead {
  const selection = String(window.getSelection() ?? '').slice(0, max);
  const text = (document.body?.innerText ?? '').slice(0, max);
  return { selection, text };
}

export async function capturePage(
  tab: { readonly url?: string; readonly title?: string },
  selectionText: string | undefined,
  readPage: ReadPage,
  now: () => Date = () => new Date(),
  autoSend = false,
): Promise<CapturedPage> {
  const url = (tab.url ?? '').slice(0, maxCapturedUrl);
  const title = (tab.title ?? '').slice(0, maxCapturedTitle);
  const fallbackSelection = (selectionText ?? '').slice(0, maxCapturedText);
  let read: PageRead | null = null;
  if (!isRestrictedUrl(url)) {
    try {
      read = await readPage();
    } catch {
      read = null;
    }
  }
  const selection =
    read !== null && read.selection.trim().length > 0
      ? read.selection.slice(0, maxCapturedText)
      : fallbackSelection;
  return {
    url,
    title,
    selection,
    text: read === null ? '' : read.text.slice(0, maxCapturedText),
    textReadable: read !== null,
    capturedAt: now().toISOString(),
    autoSend,
  };
}

export async function readTabFrame(tabId: number): Promise<PageRead | null> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: extractPage,
    args: [maxCapturedText],
  });
  const value: unknown = result?.result;
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof Reflect.get(value, 'selection') !== 'string' ||
    typeof Reflect.get(value, 'text') !== 'string'
  ) {
    return null;
  }
  return { selection: Reflect.get(value, 'selection'), text: Reflect.get(value, 'text') };
}
