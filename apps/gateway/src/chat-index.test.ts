import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchTerms } from '@fauve/shared';
import { chatCandidates, createChatIndexer, prepareChatIndex } from './chat-index.js';
import { guardedLookBack } from './look-back.js';
import {
  createMessageSearch,
  startChatIndex,
  type ChatIndexWorker,
  type MessageSearch,
} from './message-search.js';
import { openBotStore, type BotStore } from './store.js';

const first = '11111111-2222-4333-8444-555555555555';
const second = '66666666-7777-4888-8999-111111111111';
const at = '2026-12-25T13:32:00.000Z';
let dir: string;
let file: string;
let db: DatabaseSync;
let store: BotStore;
let search: MessageSearch;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-index-'));
  file = path.join(dir, 'fauve.sqlite');
  store = openBotStore(file);
  store.createBot({ id: first, name: 'Nimbus', createdAt: at });
  store.createBot({ id: second, name: 'Atlas', createdAt: at });
  db = new DatabaseSync(file);
  search = createMessageSearch(file);
});

afterEach(async () => {
  await search.close();
  db.close();
  store.close();
  await rm(dir, { recursive: true, force: true });
});

function say(id: string, content: string, botId = first): void {
  store.appendMessage({
    id,
    botId,
    content,
    createdAt: at,
    role: 'assistant',
    sourceDeviceId: null,
    screenshotId: null,
  });
}

function drain(): void {
  const batch = createChatIndexer(db);
  while (batch()) {
    /* Drain without waiting between batches in tests. */
  }
}

const candidates = (text: string) => chatCandidates(db, searchTerms(text), 'all');
const cursor = () =>
  db.prepare("SELECT value FROM counters WHERE name='chat_index_seq'").get()?.['value'];
const ids = async (text: string) => (await search.find(text, null)).hits.map((hit) => hit.id);

describe('chat search index', () => {
  it('keeps scan matches, highlights, ordering and access with literal and Unicode substrings', async () => {
    say('ticket', 'Ton billet pour Reykjavík est confirmé. Réduction 50% AX_91.');
    say('pieces', 'Rey eyk ykj kja jav avi vik.');
    say('symbols', 'a"b NEAR * () + emoji 🧊🔮🌍 et cafe\u0301');
    say('other', 'Reykjavík, demain', second);
    say('hidden', 'Only a block\n```fauve-ui\n{"type":"mail","subject":"Reykjavík"}\n```');
    db.exec("UPDATE messages SET origin='voice' WHERE id='other'");
    const queries = [
      'reykjavik',
      'ykja',
      'REYKJAVÍK',
      '50% AX_91',
      '50% absent',
      'a"b',
      'NEAR',
      '🧊🔮🌍',
      'café',
      'et cafe',
      'et',
      '5_%',
    ];
    const scan = await Promise.all(queries.map((q) => search.find(q, null)));
    expect(candidates('reykjavik')).toBeNull();
    prepareChatIndex(db);
    drain();
    expect(candidates('reykjavik')).toBe('[1,2,4,5]');
    expect(candidates('et')).toBeNull();
    expect(candidates('a"b')).toBe('[3]');
    expect(candidates('🧊🔮🌍')).toBe('[3]');
    expect(candidates('et cafe')).toBe('[3]');
    expect(chatCandidates(db, ['et', 'cafe'], 'any')).toBeNull();
    expect(candidates('a\0b')).toBeNull();
    expect(candidates('abc\uD800')).toBeNull();
    expect(await Promise.all(queries.map((q) => search.find(q, null)))).toEqual(scan);
    expect(await ids('reykjavik')).toEqual(['ticket']);
    expect((await search.find('billet', [second])).hits).toEqual([]);
    expect((await search.find('billet', [first])).hits[0]?.id).toBe('ticket');
    expect((await search.find('billet', [])).hits).toEqual([]);
  });

  it('preserves any-word ranking, time windows, member exclusions and secret masking for golems', async () => {
    say('both', 'Reykjavík Kyoto');
    say('one', 'Kyoto');
    say('other', 'Reykjavík. Code blueberry.', second);
    const lookup = guardedLookBack(search.lookBack, {
      shared: (id) => store.golemShared(id),
      ownerDevice: () => false,
      secretsKeptFrom: () => new Map([['PORTAL', 'blueberry']]),
    });
    const query = {
      botId: first,
      scope: 'everything',
      words: ['reykjavik', 'kyoto'],
      from: null,
      to: null,
      limit: 12,
    } as const;
    const scan = await lookup.search(query);
    prepareChatIndex(db);
    drain();
    expect(await lookup.search(query)).toEqual(scan);
    expect(scan.rows.map((row) => row.id)).toEqual(['both', 'other', 'one']);
    expect((await lookup.search({ ...query, words: ['blueberry'] })).rows).toEqual([]);
    expect((await lookup.search({ ...query, scope: 'own' })).rows.map((row) => row.id)).toEqual([
      'both',
      'one',
    ]);
    expect((await lookup.search({ ...query, from: '2026-12-26' })).rows).toEqual([]);
    expect(
      (await lookup.search({ ...query, words: [], to: at, scope: 'own' })).rows.map(
        (row) => row.id,
      ),
    ).toEqual(['both', 'one']);
    const member = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    store.createMember({ id: member, name: 'Ana', createdAt: at });
    store.updateMember(member, { golemIds: [second] });
    expect((await lookup.search(query)).rows.map((row) => row.id)).toEqual(['both', 'one']);
    expect(await lookup.read('other', first, 'everything')).toBeNull();
  });

  it('sees pending inserts, edits and deletes once and uses stable sequence numbers across vacuum', async () => {
    say('first', 'old station');
    say('second', 'old train');
    prepareChatIndex(db);
    drain();
    db.exec("UPDATE messages SET content='new station' WHERE id='first'");
    store.deleteMessage('second');
    say('third', 'new train');
    expect(await ids('old')).toEqual([]);
    expect(await ids('station')).toEqual(['first']);
    expect(await ids('new')).toEqual(['third', 'first']);
    drain();
    expect(candidates('old')).toBe('[]');
    expect(candidates('train')).toBe('[3]');
    store.deleteMessage('first');
    db.exec('VACUUM');
    drain();
    expect(candidates('new')).toBe('[3]');
    expect(await ids('new')).toEqual(['third']);
  });

  it('keeps the original and the shortlist in the same snapshot as another writer commits', () => {
    say('ticket', 'Reykjavík');
    prepareChatIndex(db);
    drain();
    const reader = new DatabaseSync(file, { readOnly: true });
    try {
      reader.exec('BEGIN');
      expect(chatCandidates(reader, ['reykjavik'], 'all')).toBe('[1]');
      store.deleteMessage('ticket');
      drain();
      db.exec(`INSERT INTO messages(id, bot_id, role, content, created_at, seq)
        VALUES ('replacement', '${first}', 'assistant', 'Kyoto', '${at}', 1)`);
      expect(candidates('kyoto')).toBe('[1]');
      drain();
      const current = reader.prepare('SELECT content FROM messages WHERE seq = 1');
      expect(current.get()?.['content']).toBe('Reykjavík');
      reader.exec('COMMIT');
      expect(current.get()?.['content']).toBe('Kyoto');
      expect(chatCandidates(reader, ['reykjavik'], 'all')).toBe('[]');
      expect(chatCandidates(reader, ['kyoto'], 'all')).toBe('[1]');
    } finally {
      reader.close();
    }
  });

  it('resumes a bounded build, rolls back a failed batch and rebuilds a missing index', async () => {
    for (let i = 1; i <= 130; i++) say(String(i), 'Arrival ' + i);
    prepareChatIndex(db);
    expect(cursor()).toBe(0);
    expect(createChatIndexer(db)()).toBe(true);
    const checkpoint = cursor();
    expect(checkpoint).toBeGreaterThan(0);
    expect(checkpoint).toBeLessThanOrEqual(64);
    db.close();
    db = new DatabaseSync(file);
    prepareChatIndex(db);
    expect(cursor()).toBe(checkpoint);
    expect(await ids('Arrival 130')).toEqual(['130']);
    db.exec(`CREATE TEMP TRIGGER fail_cursor BEFORE UPDATE ON counters
        BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
    expect(createChatIndexer(db)).toThrow('interrupted');
    expect(cursor()).toBe(checkpoint);
    db.exec('DROP TRIGGER fail_cursor');
    drain();
    expect(cursor()).toBe(130);
    db.exec('DROP TABLE chat_fts');
    expect(candidates('arrival')).toBeNull();
    expect(await ids('Arrival 130')).toEqual(['130']);
    prepareChatIndex(db);
    expect(cursor()).toBe(0);
    drain();
    expect(candidates('arrival 130')).toBe('[130]');
  });

  it('scans instead of dropping the newest matches when pending or indexed IDs exceed the cap', async () => {
    prepareChatIndex(db);
    for (let i = 1; i <= 513; i++) say(String(i), 'agenda ' + i);
    expect(candidates('unrelated')).toBeNull();
    const before = await search.find('agenda', null);
    expect(before.hits[0]?.id).toBe('513');
    expect(before.partial).toBe(true);
    drain();
    expect(candidates('agenda')).toBeNull();
    expect(candidates('unrelated')).toBe('[]');
    expect(await search.find('agenda', null)).toEqual(before);
  });

  it('runs the worker on startup and wakes it after a store change, yielding to a writer', async () => {
    say('old', 'Reykjavík');
    const notes: string[] = [];
    const stop = startChatIndex(file, store, (line) => notes.push(line));
    try {
      await vi.waitFor(() => expect(cursor()).toBe(1), { timeout: 3000 });
      say('new', 'Kyoto');
      db.exec('BEGIN IMMEDIATE');
      try {
        expect(await ids('kyoto')).toEqual(['new']);
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(cursor()).toBe(1);
      } finally {
        db.exec('ROLLBACK');
      }
      await vi.waitFor(() => expect(cursor()).toBe(2), { timeout: 3000 });
      expect(candidates('kyoto')).toBe('[2]');
      expect(notes).toEqual([]);
    } finally {
      await stop();
    }
  });

  it('automatically restarts the chat index worker after an unexpected crash and stops cleanly during backoff', async () => {
    class FakeWorker extends EventEmitter implements ChatIndexWorker {
      readonly messages: unknown[] = [];
      ref = vi.fn();
      unref = vi.fn();
      postMessage = vi.fn((message: unknown) => {
        this.messages.push(message);
        if (message === 'close') {
          queueMicrotask(() => this.emit('exit', 0));
        }
      });
    }

    const workers: FakeWorker[] = [];
    const notes: string[] = [];
    const stop = startChatIndex(file, store, (line) => notes.push(line), {
      createWorker: () => {
        const next = new FakeWorker();
        workers.push(next);
        return next;
      },
      initialBackoffMs: 10,
      maxBackoffMs: 20,
      maxRestarts: 2,
    });

    expect(workers).toHaveLength(1);
    workers[0]!.emit('error', new Error('sqlite busy'));
    workers[0]!.emit('exit', 1);
    await vi.waitFor(() => expect(workers).toHaveLength(2), { timeout: 1000 });
    expect(workers[1]!.messages).toContain('changed');

    say('after-restart', 'Osaka');
    await Promise.resolve();
    expect(workers[1]!.messages.filter((m) => m === 'changed').length).toBeGreaterThanOrEqual(2);

    // Crash a second time and stop while waiting in backoff — must not spawn a 3rd worker.
    workers[1]!.emit('exit', 1);
    await stop();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(workers).toHaveLength(2);
    expect(notes.some((line) => line.includes('restarting in 10ms'))).toBe(true);
  });

  it('stops restarting the chat index worker after hitting maxRestarts', async () => {
    class FakeWorker extends EventEmitter implements ChatIndexWorker {
      ref = vi.fn();
      unref = vi.fn();
      postMessage = vi.fn();
    }

    const workers: FakeWorker[] = [];
    const notes: string[] = [];
    const stop = startChatIndex(file, store, (line) => notes.push(line), {
      createWorker: () => {
        const next = new FakeWorker();
        workers.push(next);
        return next;
      },
      initialBackoffMs: 5,
      maxBackoffMs: 10,
      maxRestarts: 2,
    });

    workers[0]!.emit('exit', 1);
    await vi.waitFor(() => expect(workers).toHaveLength(2), { timeout: 1000 });
    workers[1]!.emit('exit', 1);
    await vi.waitFor(() => expect(workers).toHaveLength(3), { timeout: 1000 });
    workers[2]!.emit('exit', 1);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(workers).toHaveLength(3);
    expect(notes.some((line) => line.includes('stopped after 2 restarts'))).toBe(true);
    await stop();
  });

  it('recovers when createWorker throws synchronously during restart', async () => {
    class FakeWorker extends EventEmitter implements ChatIndexWorker {
      ref = vi.fn();
      unref = vi.fn();
      postMessage = vi.fn((message: unknown) => {
        if (message === 'close') {
          queueMicrotask(() => this.emit('exit', 0));
        }
      });
    }

    let attempts = 0;
    const workers: FakeWorker[] = [];
    const notes: string[] = [];
    const stop = startChatIndex(file, store, (line) => notes.push(line), {
      createWorker: () => {
        attempts += 1;
        if (attempts === 2) {
          throw new Error('temporary EAGAIN');
        }
        const next = new FakeWorker();
        workers.push(next);
        return next;
      },
      initialBackoffMs: 5,
      maxBackoffMs: 10,
      maxRestarts: 3,
    });

    workers[0]!.emit('exit', 1);
    await vi.waitFor(() => expect(workers).toHaveLength(2), { timeout: 1000 });
    expect(notes.some((line) => line.includes('temporary EAGAIN'))).toBe(true);
    await stop();
  });
});
