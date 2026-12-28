import { randomUUID } from 'node:crypto';
import { withoutOriginLine } from './echo-provider.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ChatMessage } from '@fauve/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reactionLines, runChatTurn, type ChatTurnInput } from './chat-turn.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import { openBotStore, type BotStore } from './store.js';

const nimbus = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Nimbus' };
const sol = { id: '7a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607', name: 'Sol' };
const createdAt = '2026-11-03T21:00:00.000Z';

class RecordingProvider implements ModelProvider {
  readonly id = 'claude-code' as const;
  readonly heard: string[] = [];
  async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
    this.heard.push(withoutOriginLine(turn.messages.at(-1)?.content ?? ''));
    yield 'Noted.';
  }
}

let dir: string;
let dbPath: string;
let store: BotStore;
let minute = 0;

function clock(): Date {
  minute += 1;
  return new Date(Date.UTC(2026, 10, 3, 21, minute));
}

function reply(botId: string, content: string, role: 'assistant' | 'user' = 'assistant') {
  const message: ChatMessage = {
    id: randomUUID(),
    botId,
    role,
    content,
    createdAt: clock().toISOString(),
    sourceDeviceId: null,
    screenshotId: null,
  };
  return store.appendMessage(message);
}

async function turn(
  provider: RecordingProvider,
  botId: string,
  content: string,
  extra: Partial<ChatTurnInput> = {},
): Promise<string> {
  for await (const _event of runChatTurn(
    { store, provider, ids: randomUUID, clock },
    { botId, content, requestId: randomUUID(), ...extra },
  )) {
    // Drained.
  }
  return provider.heard.at(-1) ?? '';
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fauve-reactions-'));
  dbPath = path.join(dir, 'fauve.sqlite');
  store = openBotStore(dbPath);
  store.createBot({ ...nimbus, createdAt });
  store.createBot({ ...sol, createdAt });
  minute = 0;
});

afterEach(async () => {
  store.close();
  await rm(dir, { recursive: true, force: true });
});

describe('the golem sees the owner reactions', () => {
  it('adds nothing when there is no reaction', async () => {
    reply(nimbus.id, 'Il fera beau demain.');
    const provider = new RecordingProvider();
    expect(await turn(provider, nimbus.id, 'Et après-demain ?')).toBe('Et après-demain ?');
  });

  it('tells the golem once, ahead of the owner message', async () => {
    const forecast = reply(nimbus.id, 'Il fera beau demain.');
    store.setReactions(nimbus.id, forecast.id, ['👍']);
    const provider = new RecordingProvider();
    expect(await turn(provider, nimbus.id, 'Et après-demain ?')).toBe(
      'The owner reacted 👍 to your message: "Il fera beau demain."\n\nEt après-demain ?',
    );
    expect(await turn(provider, nimbus.id, 'Merci')).toBe('Merci');
  });

  it('never starts a turn', () => {
    const forecast = reply(nimbus.id, 'Il fera beau demain.');
    const before = store.listMessages(nimbus.id)?.length;
    store.setReactions(nimbus.id, forecast.id, ['❤️']);
    expect(store.listMessages(nimbus.id)?.length).toBe(before);
  });

  it('keeps each golem to reactions on its own messages', async () => {
    const own = reply(nimbus.id, 'Nimbus parle.');
    const other = reply(sol.id, 'Sol parle.');
    const owner = reply(nimbus.id, 'Le propriétaire parle.', 'user');
    store.setReactions(nimbus.id, own.id, ['😂']);
    store.setReactions(sol.id, other.id, ['🙏']);
    store.setReactions(nimbus.id, owner.id, ['😮']);
    store.setReactions(nimbus.id, other.id, ['😢']);
    const provider = new RecordingProvider();
    expect(await turn(provider, nimbus.id, 'Salut')).toBe(
      'The owner reacted 😂 to your message: "Nimbus parle."\n\nSalut',
    );
    expect(await turn(provider, sol.id, 'Salut')).toBe(
      'The owner reacted 🙏 to your message: "Sol parle."\n\nSalut',
    );
  });

  it('lists the oldest message first, one line per reaction', async () => {
    const first = reply(nimbus.id, 'Premier.');
    const second = reply(nimbus.id, 'Second.');
    store.setReactions(nimbus.id, second.id, ['❤️', '👍']);
    store.setReactions(nimbus.id, first.id, ['😮']);
    const provider = new RecordingProvider();
    expect(await turn(provider, nimbus.id, 'Bon')).toBe(
      [
        'The owner reacted 😮 to your message: "Premier."',
        'The owner reacted ❤️ to your message: "Second."',
        'The owner reacted 👍 to your message: "Second."',
        '',
        'Bon',
      ].join('\n'),
    );
  });

  it('reports only what changed since the last turn', async () => {
    const forecast = reply(nimbus.id, 'Il fera beau demain.');
    store.setReactions(nimbus.id, forecast.id, ['👍']);
    const provider = new RecordingProvider();
    await turn(provider, nimbus.id, 'Un');
    store.setReactions(nimbus.id, forecast.id, ['👍', '❤️']);
    expect(await turn(provider, nimbus.id, 'Deux')).toBe(
      'The owner reacted ❤️ to your message: "Il fera beau demain."\n\nDeux',
    );
  });

  it('reports nothing for a reaction set and taken off before the golem heard of it', async () => {
    const forecast = reply(nimbus.id, 'Il fera beau demain.');
    store.setReactions(nimbus.id, forecast.id, ['👍']);
    store.setReactions(nimbus.id, forecast.id, []);
    const provider = new RecordingProvider();
    expect(await turn(provider, nimbus.id, 'Un')).toBe('Un');
    store.setReactions(nimbus.id, forecast.id, ['😢']);
    await turn(provider, nimbus.id, 'Deux');
    store.setReactions(nimbus.id, forecast.id, ['😢', '❤️']);
    store.setReactions(nimbus.id, forecast.id, ['😢']);
    expect(store.takeNewReactions(nimbus.id)).toEqual([]);
  });

  it('reports a reaction removed after the golem heard of it, once (ADR 0211)', async () => {
    const forecast = reply(nimbus.id, 'Il fera beau demain.');
    store.setReactions(nimbus.id, forecast.id, ['😢']);
    const provider = new RecordingProvider();
    await turn(provider, nimbus.id, 'Un');
    store.setReactions(nimbus.id, forecast.id, []);
    expect(await turn(provider, nimbus.id, 'Deux')).toBe(
      'The owner removed 😢 from your message: "Il fera beau demain."\n\nDeux',
    );
    expect(await turn(provider, nimbus.id, 'Trois')).toBe('Trois');
  });

  it('tells a swap as one added and one removed line, the added one first', async () => {
    const forecast = reply(nimbus.id, 'Il fera beau demain.');
    store.setReactions(nimbus.id, forecast.id, ['👍']);
    const provider = new RecordingProvider();
    await turn(provider, nimbus.id, 'Un');
    store.setReactions(nimbus.id, forecast.id, ['😠']);
    expect(store.takeNewReactions(nimbus.id)).toEqual([
      {
        messageId: forecast.id,
        content: 'Il fera beau demain.',
        reactions: ['😠'],
        removed: ['👍'],
      },
    ]);
  });

  it('keeps the old shape when nothing was removed', async () => {
    const forecast = reply(nimbus.id, 'Il fera beau demain.');
    store.setReactions(nimbus.id, forecast.id, ['❤️']);
    const [found] = store.takeNewReactions(nimbus.id);
    expect(found).toEqual({
      messageId: forecast.id,
      content: 'Il fera beau demain.',
      reactions: ['❤️'],
    });
    expect(found && 'removed' in found).toBe(false);
  });

  it('knows whether a message has reactions the golem was not told of', async () => {
    const forecast = reply(nimbus.id, 'Il fera beau demain.');
    expect(store.reactionsUnseen(nimbus.id, forecast.id)).toBe(false);
    store.setReactions(nimbus.id, forecast.id, ['👍', '❤️']);
    expect(store.reactionsUnseen(nimbus.id, forecast.id)).toBe(true);
    store.takeNewReactions(nimbus.id);
    store.setReactions(nimbus.id, forecast.id, ['❤️', '👍']);
    expect(store.reactionsUnseen(nimbus.id, forecast.id)).toBe(false);
    store.setReactions(nimbus.id, forecast.id, ['❤️']);
    expect(store.reactionsUnseen(nimbus.id, forecast.id)).toBe(true);
    expect(store.reactionsUnseen(nimbus.id, randomUUID())).toBe(false);
  });

  it('keeps reactions for the owner turn, not a routine run', async () => {
    const forecast = reply(nimbus.id, 'Il fera beau demain.');
    store.setReactions(nimbus.id, forecast.id, ['🙏']);
    const provider = new RecordingProvider();
    expect(await turn(provider, nimbus.id, 'Météo du matin', { routine: true })).toBe(
      'Météo du matin',
    );
    expect(await turn(provider, nimbus.id, 'Salut')).toBe(
      'The owner reacted 🙏 to your message: "Il fera beau demain."\n\nSalut',
    );
  });

  it('does not report reactions set before the column existed', async () => {
    const forecast = reply(nimbus.id, 'Il fera beau demain.');
    store.setReactions(nimbus.id, forecast.id, ['👍']);
    store.close();
    const db = new DatabaseSync(dbPath);
    db.exec('DROP INDEX messages_unseen_reactions');
    db.exec('ALTER TABLE messages DROP COLUMN reactions_seen');
    db.close();
    store = openBotStore(dbPath);
    expect(store.takeNewReactions(nimbus.id)).toEqual([]);
    store.setReactions(nimbus.id, forecast.id, ['👍', '❤️']);
    expect(store.takeNewReactions(nimbus.id)).toEqual([
      { messageId: forecast.id, content: 'Il fera beau demain.', reactions: ['❤️'] },
    ]);
  });
});

describe('reactionLines', () => {
  it('quotes the first 80 characters on one line', () => {
    const long = `${'a'.repeat(40)}\n\n${'b'.repeat(60)}`;
    expect(reactionLines([{ messageId: 'm', content: long, reactions: ['👍'] }])).toEqual([
      `The owner reacted 👍 to your message: "${'a'.repeat(40)} ${'b'.repeat(39)}…"`,
    ]);
  });

  it('writes a removed reaction as its own line', () => {
    expect(
      reactionLines([
        { messageId: 'm', content: 'Plan B.', reactions: ['👍'], removed: ['😠', '😢'] },
      ]),
    ).toEqual([
      'The owner reacted 👍 to your message: "Plan B."',
      'The owner removed 😠 from your message: "Plan B."',
      'The owner removed 😢 from your message: "Plan B."',
    ]);
  });

  it('gives no line for no reaction', () => {
    expect(reactionLines([])).toEqual([]);
  });
});
