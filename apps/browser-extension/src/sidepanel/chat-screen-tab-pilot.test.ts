import { tabPilotId, type Bot } from '@fauve/shared';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GatewayClient } from '../core/gateway-client';
import { forgetSession, memoryStorage, type GatewaySession } from '../core/session-store';
import { ChatScreen, tabPilotOf, updateGatewayMessage } from './ChatScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tabPilot = { id: tabPilotId, name: 'Tab Pilot', description: 'Works in your tabs' };
const scout = { id: '5c0a7b1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d', name: 'Scout', description: null };

const session = {
  baseUrl: 'http://gateway.test',
  token: 't',
  device: { id: 'd1', name: 'Chrome' },
} as unknown as GatewaySession;

function fakeClient(bots: readonly unknown[]) {
  const read: string[] = [];
  const sent: string[] = [];
  const client = {
    listBots: () => Promise.resolve(bots),
    listMessages: (id: string) => {
      read.push(id);
      return Promise.resolve([]);
    },
    voiceStatus: () => Promise.reject(new Error('no voice')),
    sendMessage: (id: string) => {
      sent.push(id);
      return new Promise<void>(() => undefined);
    },
  } as unknown as GatewayClient;
  return { client, read, sent };
}

describe('the side panel talks only to Tab Pilot', () => {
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

  async function open(client: GatewayClient, storage = memoryStorage()) {
    await storage.set({ lendTabs: false });
    await act(async () => {
      root.render(
        createElement(ChatScreen, { client, session, storage, onForget: () => Promise.resolve() }),
      );
    });
    return storage;
  }

  it('opens Tab Pilot with no picker, forgets the old pick, and sends to Tab Pilot', async () => {
    const { client, read, sent } = fakeClient([scout, tabPilot]);
    const storage = memoryStorage();
    await storage.set({ selectedBotId: scout.id });
    await open(client, storage);

    expect(container.querySelector('select')).toBeNull();
    expect(container.querySelector('.golem-list')).toBeNull();
    expect(container.textContent).not.toContain('Choose an agent');
    expect(container.textContent).not.toContain('Scout');
    expect(container.querySelector('.picker-title')?.textContent).toBe('Tab Pilot');
    expect(read).toEqual([tabPilotId]);
    expect(storage.data.has('selectedBotId')).toBe(false);

    const field = container.querySelector('textarea')!;
    expect(field.disabled).toBe(false);
    expect(field.placeholder).toBe('Message Tab Pilot');
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
      setValue.set!.call(field, 'Summarise this page');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(sent).toEqual([tabPilotId]);
  });

  it('asks to update the gateway when it has no Tab Pilot, and talks to no other golem', async () => {
    const { client, read } = fakeClient([scout]);
    await open(client);
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(updateGatewayMessage);
    expect(updateGatewayMessage).toMatch(/^Update your gateway\./);
    const field = container.querySelector('textarea')!;
    expect(field.disabled).toBe(true);
    expect(field.placeholder).toBe('Update your gateway to chat');
    expect(container.querySelector<HTMLButtonElement>('button.primary')?.disabled).toBe(true);
    expect(read).toEqual([]);
  });

  it('finds Tab Pilot by its fixed id, never by name', () => {
    const named = { ...scout, name: 'Tab Pilot' } as unknown as Bot;
    expect(tabPilotOf([named])).toBeNull();
    expect(tabPilotOf([named, tabPilot as unknown as Bot])?.id).toBe(tabPilotId);
  });

  it('removes the retired selectedBotId key with the session', async () => {
    const storage = memoryStorage();
    await storage.set({ gateway: { baseUrl: 'x' }, selectedBotId: scout.id, attachTab: true });
    await forgetSession(storage);
    expect([...storage.data.keys()]).toEqual(['attachTab']);
  });
});
