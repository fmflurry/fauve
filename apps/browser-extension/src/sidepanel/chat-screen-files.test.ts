import { tabPilotId, type OwnerFile } from '@fauve/shared';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GatewayClient } from '../core/gateway-client';
import { memoryStorage, type GatewaySession } from '../core/session-store';
import { ChatScreen } from './ChatScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const session = {
  baseUrl: 'http://gateway.test',
  token: 't',
  device: { id: 'd1', name: 'Chrome' },
} as unknown as GatewaySession;

type Sent = { content: string; attachment: OwnerFile | undefined };

function recordingClient(fail = false): { client: GatewayClient; sent: Sent[] } {
  const sent: Sent[] = [];
  const client = {
    listBots: () => Promise.resolve([{ id: tabPilotId, name: 'Tab Pilot', description: null }]),
    listMessages: () => Promise.resolve([]),
    voiceStatus: () => Promise.reject(new Error('no voice')),
    sendMessage: (
      _bot: string,
      content: string,
      _id: string,
      _signal: AbortSignal,
      _onEvent: unknown,
      attachment?: OwnerFile,
    ) => {
      sent.push({ content, attachment });
      return fail
        ? Promise.reject(new Error('The gateway could not be reached'))
        : new Promise<void>(() => undefined);
    },
  } as unknown as GatewayClient;
  return { client, sent };
}

function fakeChrome(capture: unknown) {
  const events = { addListener: () => undefined, removeListener: () => undefined };
  const messages: unknown[] = [];
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      session: { get: () => Promise.resolve({}), remove: () => Promise.resolve() },
      onChanged: events,
    },
    runtime: {
      sendMessage: (message: unknown) => {
        messages.push(message);
        return Promise.resolve(capture);
      },
    },
  };
  return messages;
}

describe('ChatScreen files', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    Element.prototype.scrollIntoView = () => undefined;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function open(client: GatewayClient): Promise<void> {
    const storage = memoryStorage();
    await storage.set({ lendTabs: false });
    await act(async () => {
      root.render(
        createElement(ChatScreen, { client, session, storage, onForget: () => Promise.resolve() }),
      );
    });
  }

  const button = (label: string): HTMLButtonElement =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

  async function send(): Promise<void> {
    await act(async () => container.querySelector<HTMLButtonElement>('button.primary')!.click());
  }

  it('captures the visible tab and sends it as the message file, with the Image line', async () => {
    const messages = fakeChrome({ ok: true, dataUrl: 'data:image/png;base64,aGk=' });
    const { client, sent } = recordingClient();
    await open(client);
    await act(async () => button('Attach a screenshot of the visible tab').click());
    expect(messages).toEqual([{ kind: 'fauve-capture-visible' }]);
    expect(container.querySelector('.file-chip')?.textContent).toMatch(
      /screenshot-\d{8}-\d{6}\.png/,
    );
    await send();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.content).toBe('Image');
    expect(sent[0]?.attachment).toMatchObject({ mimeType: 'image/png', dataBase64: 'aGk=' });
    expect(container.querySelector('.file-chip')).toBeNull();
  });

  it('says why when the tab cannot be captured', async () => {
    fakeChrome({
      ok: false,
      error: 'The tab could not be captured: Golems can use only web pages (http and https).',
    });
    const { client, sent } = recordingClient();
    await open(client);
    await act(async () => button('Attach a screenshot of the visible tab').click());
    expect(container.textContent).toContain('The tab could not be captured');
    expect(container.querySelector('.file-chip')).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('sends a picked file with the typed words, and keeps it when the send fails', async () => {
    fakeChrome(null);
    const { client, sent } = recordingClient(true);
    await open(client);
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
    const picked = new File(['quarterly numbers'], 'q3.csv', { type: 'text/csv' });
    Object.defineProperty(input, 'files', { value: [picked], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(container.querySelector('.file-chip')?.textContent).toContain('q3.csv');
    const field = container.querySelector('textarea')!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
      setValue.set!.call(field, 'Sum the totals');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await send();
    expect(sent[0]).toEqual({
      content: 'Sum the totals',
      attachment: { name: 'q3.csv', mimeType: 'text/csv', dataBase64: btoa('quarterly numbers') },
    });
    expect(field.value).toBe('Sum the totals');
    expect(container.querySelector('.file-chip')?.textContent).toContain('q3.csv');
  });

  it('removes a waiting file', async () => {
    fakeChrome({ ok: true, dataUrl: 'data:image/png;base64,aGk=' });
    const { client } = recordingClient();
    await open(client);
    await act(async () => button('Attach a screenshot of the visible tab').click());
    await act(async () => container.querySelector<HTMLButtonElement>('.file-chip button')!.click());
    expect(container.querySelector('.file-chip')).toBeNull();
  });
});
