import { TestBed } from '@angular/core/testing';
import { Store, immutable } from 'flurryx';
import { describe, expect, it } from 'vitest';
import { BotsStore } from '@/modules/bots/application/store/bots.store';
import { keepRows } from '@/modules/bots/application/store/live-turn';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';

const row = (id: string, content: string): ChatMessage => ({
  id,
  botId: 'nimbus',
  role: 'assistant',
  content,
  createdAt: '2026-12-02T08:00:00.000Z',
  sourceDeviceId: null,
  screenshotId: null,
});

interface CountStoreConfig {
  COUNT: { value: number };
}

describe('BotsStore', () => {
  it('keeps no history and no acknowledged message records, however many writes', () => {
    const store = TestBed.inject(BotsStore);
    for (let index = 0; index < 20; index++) {
      store.updateKeyedOne('MESSAGES', `golem-${index % 3}`, [row(`row-${index}`, 'hi')]);
    }

    expect(store.getHistory()).toHaveLength(1);
    expect(store.getMessages()).toHaveLength(0);
    expect(store.messages()).toHaveLength(0);
    expect(store.undo()).toBe(false);
    expect(store.get('MESSAGES')().data?.entities['golem-1']?.[0]?.id).toBe('row-19');
  });

  it('shares rows frozen with immutable, and still copies a plain value', () => {
    const store = TestBed.inject(BotsStore);
    const frozen = immutable([row('a', 'one'), row('b', 'two')]);
    const plain = [row('c', 'three')];

    store.updateKeyedOne('MESSAGES', 'nimbus', frozen);
    store.updateKeyedOne('MESSAGES', 'pebble', plain);

    expect(store.get('MESSAGES')().data?.entities['nimbus']).toBe(frozen);
    expect(Object.isFrozen(frozen[0])).toBe(true);
    expect(store.get('MESSAGES')().data?.entities['pebble']).not.toBe(plain);
    expect(store.get('MESSAGES')().data?.entities['pebble']).toEqual(plain);
  });
});

describe('a store with a history limit', () => {
  it('keeps only its newest writes, and undo reaches the oldest kept', () => {
    const CountStore = Store.for<CountStoreConfig>().build({ historyLimit: 2 });
    const store = TestBed.inject(CountStore);
    for (let value = 1; value <= 5; value++) {
      store.update('COUNT', { data: { value } });
    }

    expect(store.getHistory().map((entry) => entry.index)).toEqual([0, 1, 2]);
    expect(store.getMessages()).toHaveLength(2);
    expect(store.undo()).toBe(true);
    expect(store.get('COUNT')().data?.value).toBe(4);
    expect(store.undo()).toBe(true);
    expect(store.get('COUNT')().data?.value).toBe(3);
    expect(store.undo()).toBe(false);
  });
});

describe('keepRows', () => {
  it('gives the held rows back when a read changed nothing', () => {
    const held = immutable([row('a', 'one'), row('b', 'two')]);

    expect(keepRows(held, [row('a', 'one'), row('b', 'two')])).toBe(held);
  });

  it('keeps each unchanged row as the held one and freezes what it gives', () => {
    const held = immutable([row('a', 'one'), row('b', 'two')]);

    const rows = keepRows(held, [row('a', 'one'), row('b', 'edited'), row('c', 'new')]);

    expect(rows).not.toBe(held);
    expect(rows[0]).toBe(held[0]);
    expect(rows[1]?.content).toBe('edited');
    expect(rows[2]?.content).toBe('new');
    expect(Object.isFrozen(rows)).toBe(true);
    expect(Object.isFrozen(rows[2])).toBe(true);
  });

  it('freezes a first read', () => {
    const rows = keepRows(undefined, [row('a', 'one')]);

    expect(Object.isFrozen(rows)).toBe(true);
    expect(Object.isFrozen(rows[0])).toBe(true);
  });
});
