import type { TabAnswer, TabCommandEvent, TabPresence } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { GatewayError, readTabStream } from './gateway-client';
import {
  presenceTabs,
  retryDelayMs,
  runTabLink,
  unknownCommandAnswer,
  type TabLinkState,
} from './tab-link';

const command: TabCommandEvent = {
  type: 'tab.command',
  id: '00000000-0000-4000-8000-000000000001',
  botId: 'bot-1',
  botName: 'Scout',
  command: { kind: 'snapshot' },
};

function body(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

describe('tab stream reading', () => {
  it('hands over commands and names the ones it cannot read', async () => {
    const commands: TabCommandEvent[] = [];
    const unknown: string[] = [];
    const odd = {
      ...command,
      id: '00000000-0000-4000-8000-000000000002',
      command: { kind: 'fly' },
    };
    await readTabStream(
      body(
        `: open\n\ndata: ${JSON.stringify(command)}\n\n: ping\n\ndata: ${JSON.stringify(odd)}\n\n`,
      ),
      (event) => commands.push(event),
      (id) => unknown.push(id),
    );
    expect(commands).toEqual([command]);
    expect(unknown).toEqual([odd.id]);
  });

  it('ends a stream quiet for too long', async () => {
    const silent = new ReadableStream<Uint8Array>({ start() {} });
    await expect(
      readTabStream(
        silent,
        () => undefined,
        () => undefined,
        20,
      ),
    ).rejects.toMatchObject({
      code: 'stream_idle',
    });
  });
});

describe('tab link', () => {
  const presence: TabPresence = { name: 'Chrome', tabs: [] };

  it('posts its presence once open, passes commands on, and comes back after a break', async () => {
    const controller = new AbortController();
    const states: TabLinkState[] = [];
    const posted: TabPresence[] = [];
    const answers: [string, TabAnswer][] = [];
    const waits: number[] = [];
    const received: TabCommandEvent[] = [];
    let opens = 0;
    await runTabLink({
      client: {
        async openTabStream(_signal, onCommand, onUnknown, onOpen) {
          opens += 1;
          if (opens === 1) {
            throw new GatewayError(0, 'unreachable', 'down');
          }
          onOpen();
          onCommand(command);
          onUnknown('00000000-0000-4000-8000-000000000009');
          await Promise.resolve();
          controller.abort();
        },
        async postTabPresence(value) {
          posted.push(value);
        },
        async answerTabCommand(id, answer) {
          answers.push([id, answer]);
        },
      },
      signal: controller.signal,
      presence: async () => presence,
      onCommand: (event) => received.push(event),
      onState: (state) => states.push(state),
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(states).toEqual(['connecting', 'offline', 'connecting', 'connected']);
    expect(waits).toEqual([1_000]);
    expect(received).toEqual([command]);
    expect(posted).toEqual([presence]);
    expect(answers).toEqual([['00000000-0000-4000-8000-000000000009', unknownCommandAnswer]]);
  });

  it('stops when the device is no longer paired', async () => {
    const states: TabLinkState[] = [];
    await runTabLink({
      client: {
        openTabStream: async () => {
          throw new GatewayError(401, 'unauthorized', 'gone');
        },
        postTabPresence: async () => undefined,
        answerTabCommand: async () => undefined,
      },
      signal: new AbortController().signal,
      presence: async () => presence,
      onCommand: () => undefined,
      onState: (state) => states.push(state),
      sleep: async () => undefined,
    });
    expect(states).toEqual(['connecting', 'offline']);
  });

  it('waits longer after each failure, up to 30 s', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(retryDelayMs)).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000,
    ]);
  });
});

describe('tab presence', () => {
  it('lists web tabs only, addresses without query, the focused active tab first', () => {
    const tabs = [
      { id: 1, url: 'chrome://settings', title: 'Settings', active: true },
      { id: 2, url: 'https://a.example/inbox?token=secret#m1', title: 'Inbox', active: false },
      { id: 3, url: 'https://b.example/', title: 'B', active: true },
      { id: -1, url: 'https://c.example/', title: 'C', active: false },
    ] as chrome.tabs.Tab[];
    expect(presenceTabs(tabs, 3)).toEqual([
      { id: '3', url: 'https://b.example/', title: 'B', active: true },
      { id: '2', url: 'https://a.example/inbox', title: 'Inbox', active: false },
    ]);
  });
});
