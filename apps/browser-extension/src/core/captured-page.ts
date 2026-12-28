export type CapturedPage = {
  readonly url: string;
  readonly title: string;
  readonly selection: string;
  readonly text: string;
  readonly textReadable: boolean;
  readonly capturedAt: string;
  readonly autoSend: boolean;
};

export const autoSendWindowMs = 60_000;

export const autoSentKey = 'autoSentPage';

export type Lock = <T>(name: string, run: () => Promise<T>) => Promise<T>;

export const webLock: Lock = <T>(name: string, run: () => Promise<T>): Promise<T> =>
  typeof navigator !== 'undefined' && navigator.locks !== undefined
    ? (navigator.locks.request(name, run) as Promise<T>)
    : run();

export async function claimAutoSend(
  area: {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
  },
  capturedAt: string,
  lock: Lock = webLock,
): Promise<boolean> {
  return lock('fauve-auto-send', async () => {
    const items = await area.get(autoSentKey);
    if (items[autoSentKey] === capturedAt) {
      return false;
    }
    await area.set({ [autoSentKey]: capturedAt });
    return true;
  });
}

export function shouldAutoSend(
  page: CapturedPage | null,
  context: {
    readonly now: number;
    readonly golemPicked: boolean;
    readonly streaming: boolean;
    readonly sent: string | null;
  },
): page is CapturedPage {
  if (page === null || !page.autoSend || !context.golemPicked || context.streaming) {
    return false;
  }
  if (context.sent === page.capturedAt) {
    return false;
  }
  const age = context.now - Date.parse(page.capturedAt);
  return Number.isFinite(age) && age >= -5_000 && age <= autoSendWindowMs;
}

export const capturedPageKey = 'capturedPage';

export const maxCapturedText = 20_000;
export const maxCapturedUrl = 2048;
export const maxCapturedTitle = 300;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readCapturedPage(value: unknown): CapturedPage | null {
  if (
    !isRecord(value) ||
    typeof value.url !== 'string' ||
    typeof value.title !== 'string' ||
    typeof value.selection !== 'string' ||
    typeof value.text !== 'string' ||
    typeof value.textReadable !== 'boolean' ||
    typeof value.capturedAt !== 'string'
  ) {
    return null;
  }
  return {
    url: value.url.slice(0, maxCapturedUrl),
    title: value.title.slice(0, maxCapturedTitle),
    selection: value.selection.slice(0, maxCapturedText),
    text: value.text.slice(0, maxCapturedText),
    textReadable: value.textReadable,
    capturedAt: value.capturedAt,
    autoSend: value.autoSend === true,
  };
}
