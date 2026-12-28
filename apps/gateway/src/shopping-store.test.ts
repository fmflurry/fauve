import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultShoppingTemplate, parseShoppingChange, shoppingMax } from '@fauve/shared';
import { openBotStore } from './store.js';

describe('shopping on the host', () => {
  it('survives reopening, handles a resumed message once, and only undoes the latest removal', () => {
    const directory = mkdtempSync(join(tmpdir(), 'fauve-shopping-'));
    const path = join(directory, 'fauve.sqlite');
    let store = openBotStore(path);
    try {
      const botId = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      store.createBot({ id: botId, name: 'Moka', createdAt });
      const message = store.appendMessage({
        id: crypto.randomUUID(),
        botId,
        role: 'user',
        content: '/courses lait',
        createdAt,
        sourceDeviceId: null,
        screenshotId: null,
      });
      const add = { type: 'add' as const, labels: ['lait'] };
      store.shopping.update(add, message.id);
      store.close();
      store = openBotStore(path);
      let events = 0;
      const stop = store.shopping.watch(() => events++);
      const shopping = store.shopping;
      expect(shopping.update(add, message.id)).toMatchObject({
        revision: 1,
        items: [{ label: 'lait' }],
      });
      expect(events).toBe(0);
      const id = shopping.read().items[0]!.id;
      expect(
        shopping.update({ type: 'edit', id, label: '2 L de lait', revision: 1 }),
      ).toMatchObject({ items: [{ label: '2 L de lait' }] });
      expect(shopping.update({ type: 'remove', id })).toMatchObject({ items: [], canUndo: true });
      expect(typeof shopping.update({ type: 'check', id, checked: true })).toBe('string');
      expect(shopping.update({ type: 'undo', revision: 3 })).toMatchObject({ items: [{ id }] });
      expect(shopping.update({ type: 'pin', pinned: false })).toMatchObject({ pinned: false });
      expect(typeof shopping.update({ type: 'undo', revision: 5 })).toBe('string');
      expect(typeof shopping.update({ type: 'add', labels: Array(shoppingMax).fill('pain') })).toBe(
        'string',
      );
      expect(events).toBe(4);
      stop();
      shopping.update({ type: 'create', name: 'Marché', revision: shopping.read().revision });
      expect(shopping.update(add, message.id)).toMatchObject({ name: 'Marché', items: [] });
      expect(shopping.additionListId(message.id)).toBe('default');
      shopping.update({ type: 'select', listId: 'default', revision: shopping.read().revision });
      shopping.update({ type: 'enable', enabled: false });
      expect(events).toBe(4);
      expect(shopping.update({ type: 'enable', enabled: true })).toMatchObject({
        items: [{ id }],
        pinned: false,
      });
    } finally {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

it('isolates named lists and restores the current list on undo', () => {
  const store = openBotStore(':memory:');
  try {
    const shop = store.shopping;
    shop.update({ type: 'add', labels: ['pain'] });
    const first = shop.read().listId;
    shop.update({ type: 'create', name: 'Maison', revision: 1 });
    const second = shop.read().listId;
    expect(shop.read().items).toEqual([]);
    expect(typeof shop.update({ type: 'create', name: 'maison', revision: 2 })).toBe('string');
    shop.update({ type: 'add', labels: ['savon'] });
    shop.update({ type: 'select', listId: first, revision: 3 });
    expect(shop.read().items.map((i) => i.label)).toEqual(['pain']);
    expect(typeof shop.update({ type: 'delete', listId: first, revision: 3 })).toBe('string');
    shop.update({ type: 'delete', listId: first, revision: 4 });
    expect(shop.read()).toMatchObject({ listId: second, items: [{ label: 'savon' }] });
    shop.update({ type: 'undo', revision: 5 });
    expect(shop.read()).toMatchObject({
      listId: first,
      items: [{ label: 'pain' }],
      others: [{ listId: second }],
    });
  } finally {
    store.close();
  }
});

it('changes presentation without losing a removal snapshot and rejects stale or unsafe edits', () => {
  const store = openBotStore(':memory:');
  try {
    const shop = store.shopping;
    shop.update({ type: 'add', labels: ['pommes'] });
    shop.update({ type: 'remove', id: shop.read().items[0]!.id });
    const template = { ...defaultShoppingTemplate, largeCheckboxes: true };
    const command = { type: 'template' as const, revision: 2, template };
    expect(
      parseShoppingChange({ ...command, template: { ...template, html: '<script>' } }).success,
    ).toBe(false);
    expect(shop.update(command)).toMatchObject({ canUndo: true, template });
    expect(typeof shop.update(command)).toBe('string');
    expect(shop.update({ type: 'undo', revision: 3 })).toMatchObject({
      items: [{ label: 'pommes' }],
      template,
    });
    shop.update({ type: 'template', revision: 4, template: null });
    expect(shop.read().template).toBeUndefined();
  } finally {
    store.close();
  }
});
