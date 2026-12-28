import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerEvent } from '@fauve/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { AcpModelProvider, promptBlocks, unseenImageNote } from './acp-provider.js';
import { runChatTurn } from './chat-turn.js';
import { samplePng } from './computer.js';
import { openBotStore, type BotStore } from './store.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-photo-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
};
const photoId = '0b6f9a52-2c1d-4f7e-9a0b-1c2d3e4f5a6b';

type Shown = { prompt: string; images: { mimeType: string; data: string }[] };

function freshStore(): BotStore {
  const store = openBotStore(path.join(scratch, `fauve-${crypto.randomUUID()}.sqlite`));
  store.createBot(bot);
  return store;
}

async function say(
  content: string,
  options: { screenshotId?: string; env?: Record<string, string>; stored?: boolean } = {},
): Promise<Shown> {
  const events: ServerEvent[] = [];
  for await (const event of runChatTurn(
    {
      store: freshStore(),
      provider: new AcpModelProvider({
        command: process.execPath,
        args: [fixture],
        root: path.join(scratch, 'acp'),
        log: () => undefined,
        ...(options.env === undefined ? {} : { env: options.env }),
      }),
      ids: () => crypto.randomUUID(),
      clock: () => new Date(Date.UTC(2026, 10, 19)),
      sandboxRoot: path.join(scratch, 'sandbox'),
      readScreenshot: (id) => (id === photoId && options.stored !== false ? samplePng : null),
    },
    {
      botId: bot.id,
      content,
      requestId: crypto.randomUUID(),
      ...(options.screenshotId === undefined ? {} : { screenshotId: options.screenshotId }),
    },
  )) {
    events.push(event);
  }
  const last = events.at(-1);
  if (last?.type !== 'chat.done') {
    throw new Error(`not done: ${last?.type}`);
  }
  return JSON.parse(last.assistantMessage.content) as Shown;
}

describe('a photo the owner sends', () => {
  it('reaches an agent that takes pictures as an image block after the text', async () => {
    const shown = await say('SHOW what is in this photo?', { screenshotId: photoId });
    expect(shown.images).toEqual([{ mimeType: 'image/png', data: samplePng.toString('base64') }]);
    expect(shown.prompt).toContain('SHOW what is in this photo?');
    expect(shown.prompt).not.toContain(unseenImageNote);
  });

  it('tells an agent that cannot see pictures that one came', async () => {
    const shown = await say('SHOW look', {
      screenshotId: photoId,
      env: { FAKE_ACP_NO_IMAGE: '1' },
    });
    expect(shown.images).toEqual([]);
    expect(shown.prompt).toContain(unseenImageNote);
  });

  it('sends only text for a message with no picture, or one whose file is gone', async () => {
    expect((await say('SHOW plain')).images).toEqual([]);
    const gone = await say('SHOW gone', { screenshotId: photoId, stored: false });
    expect(gone.images).toEqual([]);
    expect(gone.prompt).not.toContain(unseenImageNote);
  });
});

describe('a photo on a retried message', () => {
  it('goes again when the stored message is answered again', async () => {
    const store = freshStore();
    const row = store.appendMessage({
      id: crypto.randomUUID(),
      botId: bot.id,
      role: 'user',
      content: 'SHOW again?',
      createdAt: '2026-11-19T00:00:00.000Z',
      sourceDeviceId: null,
      screenshotId: photoId,
      replyToId: null,
    });
    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(
      {
        store,
        provider: new AcpModelProvider({
          command: process.execPath,
          args: [fixture],
          root: path.join(scratch, 'acp'),
          log: () => undefined,
        }),
        ids: () => crypto.randomUUID(),
        clock: () => new Date(Date.UTC(2026, 10, 19)),
        sandboxRoot: path.join(scratch, 'sandbox'),
        readScreenshot: (id) => (id === photoId ? samplePng : null),
      },
      { botId: bot.id, content: row.content, requestId: crypto.randomUUID(), durable: true },
      row,
    )) {
      events.push(event);
    }
    const last = events.at(-1);
    const shown = JSON.parse(
      last?.type === 'chat.done' ? last.assistantMessage.content : '{}',
    ) as Shown;
    expect(shown.images).toEqual([{ mimeType: 'image/png', data: samplePng.toString('base64') }]);
  });
});

describe('promptBlocks', () => {
  const image = { mimeType: 'image/png', data: 'AAAA' };
  const takes = { agentCapabilities: { promptCapabilities: { image: true } } };

  it('is one text block when there is no picture', () => {
    expect(promptBlocks('hi', [], takes)).toEqual([{ type: 'text', text: 'hi' }]);
  });

  it('adds each picture after the text for an agent that takes them', () => {
    expect(promptBlocks('hi', [image], takes)).toEqual([
      { type: 'text', text: 'hi' },
      { type: 'image', mimeType: 'image/png', data: 'AAAA' },
    ]);
  });

  it('says a picture came when the agent does not take them', () => {
    for (const init of [
      null,
      {},
      { agentCapabilities: { promptCapabilities: { image: false } } },
    ]) {
      expect(promptBlocks('hi', [image], init)).toEqual([
        { type: 'text', text: `hi\n\n${unseenImageNote}` },
      ]);
    }
  });
});
