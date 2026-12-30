import { tabPilotId, type BotStreamEvent, type ChatMessage } from '@fauve/shared';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { ChatScreen } from '../sidepanel/ChatScreen';
import { GatewayError, type GatewayClient } from './gateway-client';
import {
  consumeBotEvents,
  liveAction,
  readBotEvents,
  runLiveSync,
  type LiveSyncState,
} from './live-sync';
import { memoryStorage, type GatewaySession } from './session-store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('live events', () => {
  it('reads known events, skips pings, broken frames, and newer types', () => {
    const buffer = [
      ': open',
      'data: {"type":"bot.changed","botId":"b1"}',
      ': ping',
      'data: not json',
      'data: {"type":"bot.someday","botId":"b1"}',
      'data: {"type":"bot.working","botId":"b1","working":true}',
      'data: {"type":"bot.chan',
    ].join('\n\n');
    const read = consumeBotEvents(buffer);
    expect(read.events).toEqual([
      { type: 'bot.changed', botId: 'b1' },
      { type: 'bot.working', botId: 'b1', working: true },
    ]);
    expect(read.rest).toBe('data: {"type":"bot.chan');
  });

  it('ends a stream quiet for too long', async () => {
    await expect(
      readBotEvents(new ReadableStream<Uint8Array>({ start() {} }), () => undefined, 20),
    ).rejects.toMatchObject({ code: 'stream_idle' });
  });

  it('maps an event to what the panel does for the golem on screen', () => {
    const known = ['b1', 'b2'];
    expect(liveAction({ type: 'bot.changed', botId: 'b1' }, 'b1', known)).toEqual({
      kind: 'reload',
    });
    expect(liveAction({ type: 'bot.changed', botId: 'b2' }, 'b1', known)).toEqual({ kind: 'none' });
    expect(liveAction({ type: 'bot.changed', botId: 'b9' }, 'b1', known)).toEqual({ kind: 'bots' });
    expect(liveAction({ type: 'bot.working', botId: 'b1', working: true }, 'b1', known)).toEqual({
      kind: 'working',
      working: true,
    });
    expect(liveAction({ type: 'bot.working', botId: 'b2', working: true }, 'b1', known)).toEqual({
      kind: 'none',
    });
  });

  it('comes back after a break, reads what it missed on open, and stops on 401', async () => {
    const controller = new AbortController();
    const states: LiveSyncState[] = [];
    const waits: number[] = [];
    let opens = 0;
    let reads = 0;
    await runLiveSync({
      client: {
        async openEvents(_signal, _onEvent, onOpen) {
          opens += 1;
          if (opens === 1) {
            throw new GatewayError(0, 'unreachable', 'down');
          }
          if (opens === 2) {
            onOpen();
            return;
          }
          throw new GatewayError(401, 'unauthorized', 'gone');
        },
      },
      signal: controller.signal,
      onEvent: () => undefined,
      onOpen: () => {
        reads += 1;
      },
      onState: (state) => states.push(state),
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(states).toEqual([
      'connecting',
      'offline',
      'connecting',
      'live',
      'offline',
      'connecting',
      'offline',
    ]);
    expect(waits).toEqual([1_000, 1_000]);
    expect(reads).toBe(1);
  });

  it('routes approval.changed only for the shown bot', () => {
    const approvalId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    expect(
      liveAction(
        { type: 'approval.changed', botId: tabPilotId, approvalId, status: 'approved' },
        tabPilotId,
        [tabPilotId],
      ),
    ).toEqual({ kind: 'approval', approvalId, status: 'approved' });
    expect(
      liveAction(
        { type: 'approval.changed', botId: 'other-bot', approvalId, status: 'approved' },
        tabPilotId,
        [tabPilotId],
      ),
    ).toEqual({ kind: 'none' });
  });
});

describe('ChatScreen live sync', () => {
  const session = {
    baseUrl: 'http://gateway.test',
    token: 't',
    device: { id: 'd1', name: 'Chrome' },
  } as unknown as GatewaySession;

  const row = (id: string, role: 'user' | 'assistant', content: string, at: string): ChatMessage =>
    ({ id, botId: tabPilotId, role, content, createdAt: at }) as ChatMessage;

  it('shows a message written on another device, and the golem working on it, without reopening', async () => {
    const events = { addListener: () => undefined, removeListener: () => undefined };
    (globalThis as { chrome?: unknown }).chrome = {
      storage: {
        session: { get: () => Promise.resolve({}), remove: () => Promise.resolve() },
        onChanged: events,
      },
    };
    Element.prototype.scrollIntoView = () => undefined;
    let push: (event: BotStreamEvent) => void = () => undefined;
    let stored: ChatMessage[] = [
      row('m1', 'user', 'Hello from the panel', '2026-11-29T10:00:00.000Z'),
    ];
    let listed = 0;
    const client = {
      listBots: () => Promise.resolve([{ id: tabPilotId, name: 'Tab Pilot', description: null }]),
      listMessages: () => {
        listed += 1;
        return Promise.resolve(stored);
      },
      voiceStatus: () => Promise.reject(new Error('no voice')),
      openEvents: (
        signal: AbortSignal,
        onEvent: (event: BotStreamEvent) => void,
        onOpen: () => void,
      ) => {
        push = onEvent;
        onOpen();
        return new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
      },
    } as unknown as GatewayClient;
    const storage = memoryStorage();
    await storage.set({ lendTabs: false });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(ChatScreen, { client, session, storage, onForget: () => Promise.resolve() }),
      );
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(container.textContent).toContain('Hello from the panel');
    const before = listed;

    stored = [...stored, row('m2', 'user', 'Sent from my phone', '2026-11-29T10:01:00.000Z')];
    await act(async () => {
      push({ type: 'bot.changed', botId: tabPilotId });
      push({ type: 'bot.working', botId: tabPilotId, working: true });
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(container.textContent).toContain('Sent from my phone');
    expect(container.textContent).toContain(
      'Tab Pilot is working on a message from another device…',
    );

    stored = [
      ...stored,
      row('m3', 'assistant', 'Answer for the phone', '2026-11-29T10:01:05.000Z'),
    ];
    await act(async () => {
      push({ type: 'bot.changed', botId: tabPilotId });
      push({ type: 'bot.working', botId: tabPilotId, working: false });
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(container.textContent).toContain('Answer for the phone');
    expect(container.textContent).not.toContain('is working on a message from another device');
    expect(listed - before).toBe(2);
    act(() => root.unmount());
    container.remove();
  });
});
