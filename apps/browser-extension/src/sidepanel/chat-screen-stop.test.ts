import { tabPilotId } from '@fauve/shared';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GatewayClient } from '../core/gateway-client';
import { memoryStorage, type GatewaySession } from '../core/session-store';
import { ChatScreen } from './ChatScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function runningClient(): { client: GatewayClient; stops: () => number } {
  let stops = 0;
  const client = {
    listBots: () => Promise.resolve([{ id: tabPilotId, name: 'Tab Pilot', description: null }]),
    listMessages: () => Promise.resolve([]),
    voiceStatus: () => Promise.reject(new Error('no voice')),
    sendMessage: (_bot: string, _content: string, _id: string, signal: AbortSignal) =>
      new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          stops += 1;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }),
  } as unknown as GatewayClient;
  return { client, stops: () => stops };
}

const session = {
  baseUrl: 'http://gateway.test',
  token: 't',
  device: { id: 'd1', name: 'Chrome' },
} as unknown as GatewaySession;

describe('ChatScreen Stop', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    Element.prototype.scrollIntoView = () => undefined;
    (globalThis as { chrome?: unknown }).chrome = {
      storage: {
        session: { get: () => Promise.resolve({}), remove: () => Promise.resolve() },
        onChanged: { addListener: () => undefined, removeListener: () => undefined },
      },
    };
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function running(): Promise<{ stops: () => number; stop: HTMLButtonElement }> {
    const { client, stops } = runningClient();
    const storage = memoryStorage();
    await storage.set({ lendTabs: false });
    await act(async () => {
      root.render(
        createElement(ChatScreen, { client, session, storage, onForget: () => Promise.resolve() }),
      );
    });
    const field = container.querySelector('textarea')!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
      setValue.set!.call(field, 'Summarise the release notes');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    const stop = container.querySelector<HTMLButtonElement>('button.stop')!;
    expect(stop).not.toBeNull();
    return { stops, stop };
  }

  const dialog = (): HTMLElement | null => container.querySelector('[role="alertdialog"]');
  const button = (label: string): HTMLButtonElement =>
    [...container.querySelectorAll<HTMLButtonElement>('.confirm button')].find(
      (entry) => entry.textContent === label,
    )!;

  it('asks first, naming the job, with Cancel focused', async () => {
    const { stops, stop } = await running();
    await act(async () => stop.click());
    expect(stops()).toBe(0);
    const asked = dialog()!;
    expect(asked.getAttribute('aria-modal')).toBe('true');
    expect(
      container.querySelector(`[id="${asked.getAttribute('aria-labelledby')}"]`)?.textContent,
    ).toBe('Stop the current job?');
    expect(asked.textContent).toContain('“Summarise the release notes”');
    expect(document.activeElement).toBe(button('Cancel'));
  });

  it('keeps the turn running on Cancel, Escape, and the backdrop', async () => {
    const { stops, stop } = await running();
    stop.focus();
    await act(async () => stop.click());
    await act(async () => button('Cancel').click());
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(stop);

    await act(async () => stop.click());
    await act(async () => {
      dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(dialog()).toBeNull();

    await act(async () => stop.click());
    await act(async () => container.querySelector<HTMLElement>('.confirm-backdrop')!.click());
    expect(dialog()).toBeNull();
    expect(stops()).toBe(0);
    expect(container.querySelector('button.stop')).not.toBeNull();
  });

  it('stops the turn once when the owner confirms', async () => {
    const { stops, stop } = await running();
    await act(async () => stop.click());
    await act(async () => button('Stop').click());
    expect(stops()).toBe(1);
    expect(dialog()).toBeNull();
    expect(container.querySelector('button.stop')).toBeNull();
  });
});
