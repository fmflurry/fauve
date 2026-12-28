import { describe, expect, it } from 'vitest';
import {
  autoSendWindowMs,
  claimAutoSend,
  readCapturedPage,
  shouldAutoSend,
  type Lock,
} from './captured-page';
import { capturePage, isRestrictedUrl } from './page-capture';
import { composePageMessage, pageTextUnreadable } from './page-fence';

const now = () => new Date('2026-11-27T10:00:00.000Z');

describe('capturePage', () => {
  it('reads the selection and text from the page', async () => {
    const page = await capturePage(
      { url: 'https://example.com/', title: 'Example' },
      'menu selection',
      async () => ({ selection: 'page selection', text: 'All the text' }),
      now,
    );
    expect(page).toEqual({
      url: 'https://example.com/',
      title: 'Example',
      selection: 'page selection',
      text: 'All the text',
      textReadable: true,
      capturedAt: '2026-11-27T10:00:00.000Z',
      autoSend: false,
    });
  });

  it('falls back to the menu selection when the page has none', async () => {
    const page = await capturePage(
      { url: 'https://example.com/', title: 'Example' },
      'menu selection',
      async () => ({ selection: '', text: 'Text' }),
      now,
    );
    expect(page.selection).toBe('menu selection');
  });

  it('never scripts a restricted page and keeps its address and title', async () => {
    let tried = false;
    const page = await capturePage(
      { url: 'chrome://settings/', title: 'Settings' },
      undefined,
      async () => {
        tried = true;
        return { selection: '', text: 'x' };
      },
      now,
    );
    expect(tried).toBe(false);
    expect(page).toMatchObject({
      url: 'chrome://settings/',
      title: 'Settings',
      textReadable: false,
    });
    expect(composePageMessage('', page)).toContain(`\n${pageTextUnreadable}\n`);
  });

  it('survives an injection Chrome refuses, such as a PDF', async () => {
    const page = await capturePage(
      { url: 'https://example.com/file.pdf', title: 'file.pdf' },
      'picked in the viewer',
      async () => {
        throw new Error('Cannot access contents of the page');
      },
      now,
    );
    expect(page).toMatchObject({
      url: 'https://example.com/file.pdf',
      selection: 'picked in the viewer',
      text: '',
      textReadable: false,
    });
  });

  it('caps what crosses from the page', async () => {
    const page = await capturePage(
      { url: 'https://example.com/', title: 'T'.repeat(1000) },
      undefined,
      async () => ({ selection: '', text: 'x'.repeat(50_000) }),
      now,
    );
    expect(page.text).toHaveLength(20_000);
    expect(page.title).toHaveLength(300);
  });

  it('knows the restricted addresses', () => {
    expect(isRestrictedUrl('chrome-extension://abc/sidepanel.html')).toBe(true);
    expect(isRestrictedUrl('https://chromewebstore.google.com/detail/x')).toBe(true);
    expect(isRestrictedUrl('https://chrome.google.com/webstore/detail/x')).toBe(true);
    expect(isRestrictedUrl('')).toBe(true);
    expect(isRestrictedUrl('https://example.com/')).toBe(false);
  });
});

describe('readCapturedPage', () => {
  it('reads a stored page and refuses anything else', () => {
    const stored = {
      url: 'https://example.com/',
      title: 'Example',
      selection: '',
      text: 'Text',
      textReadable: true,
      capturedAt: '2026-11-27T10:00:00.000Z',
      autoSend: false,
    };
    expect(readCapturedPage(stored)).toEqual(stored);
    expect(readCapturedPage({ ...stored, text: 3 })).toBeNull();
    expect(readCapturedPage(undefined)).toBeNull();
  });
});

describe('auto-send of a right-click page', () => {
  const page = {
    url: 'https://a.example/',
    title: 'A',
    selection: '',
    text: 'x',
    textReadable: true,
    capturedAt: '2026-11-29T10:00:00.000Z',
    autoSend: true,
  };
  const now = Date.parse('2026-11-29T10:00:10.000Z');
  const ready = { now, golemPicked: true, streaming: false, sent: null };

  it('sends a fresh page the menu asked to send', () => {
    expect(shouldAutoSend(page, ready)).toBe(true);
  });

  it('waits without a golem, during a turn, once sent, when stale, or when only queued', () => {
    expect(shouldAutoSend(page, { ...ready, golemPicked: false })).toBe(false);
    expect(shouldAutoSend(page, { ...ready, streaming: true })).toBe(false);
    expect(shouldAutoSend(page, { ...ready, sent: page.capturedAt })).toBe(false);
    expect(shouldAutoSend(page, { ...ready, now: now + autoSendWindowMs })).toBe(false);
    expect(shouldAutoSend({ ...page, autoSend: false }, ready)).toBe(false);
    expect(shouldAutoSend(null, ready)).toBe(false);
  });

  it('carries the menu flag through capture and storage', async () => {
    const captured = await capturePage(
      { url: 'https://a.example/', title: 'A' },
      undefined,
      () => Promise.resolve({ selection: '', text: 'x' }),
      () => new Date('2026-11-29T10:00:00.000Z'),
      true,
    );
    expect(captured.autoSend).toBe(true);
    expect(readCapturedPage(captured)?.autoSend).toBe(true);
    expect(readCapturedPage({ ...captured, autoSend: 'yes' })?.autoSend).toBe(false);
  });
});

describe('claiming a right-click page', () => {
  it('lets one claimer send it, however many panels race', async () => {
    const items: Record<string, unknown> = {};
    const area = {
      get: async () => ({ ...items }),
      set: async (next: Record<string, unknown>) => {
        await Promise.resolve();
        Object.assign(items, next);
      },
    };
    let chain: Promise<unknown> = Promise.resolve();
    const lock: Lock = (_name, run) => {
      const next = chain.then(run);
      chain = next.catch(() => undefined);
      return next;
    };
    const claims = await Promise.all([
      claimAutoSend(area, 'a', lock),
      claimAutoSend(area, 'a', lock),
      claimAutoSend(area, 'a', lock),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await claimAutoSend(area, 'b', lock)).toBe(true);
  });
});
