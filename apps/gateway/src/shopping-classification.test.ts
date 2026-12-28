import { describe, expect, it, vi } from 'vitest';
import { shoppingChat } from './shopping-chat.js';
import { createPluginsMcp } from './plugins-mcp.js';
import { hostDeviceId, openBotStore } from './store.js';
import { localShoppingClassifier } from './shopping-ollama.js';

const owner = { authorized: () => true };
const add = { type: 'add' as const, labels: ['socks', '2 kg de riz'] };

describe('optional classification of shopping additions', () => {
  it('sends only the target list and commits the entire result once, preserving identity and owner choices', async () => {
    const store = openBotStore(':memory:');
    try {
      const shop = store.shopping;
      shop.update({ type: 'add', labels: ['socks', 'sirop'] });
      const [old, manual] = shop.read().items;
      shop.update({ type: 'check', id: old!.id, checked: true });
      shop.update({ type: 'edit', id: manual!.id, label: 'sirop', aisle: 'Boissons', revision: 2 });
      shop.update({ type: 'create', name: 'Autre', revision: 3 });
      shop.update({ type: 'add', labels: ['privé'] });
      const notify = vi.fn();
      shop.watch(notify);
      const classify = vi.fn(async () => ({ p0: 'Vêtements', p1: 'Épicerie' }) as const);
      shop.setClassifier(classify);
      const request = 'Ajoute socks et 2 kg de riz à ma liste de courses';
      const pending = shop.change({ ...add, listId: 'default' }, { ...owner, request });
      expect(shop.read().revision).toBe(5);
      expect(notify).not.toHaveBeenCalled();
      await pending;
      expect(classify).toHaveBeenCalledExactlyOnceWith(
        {
          request,
          current: [{ label: 'sirop', aisle: 'Boissons' }],
          add: { p0: 'socks', p1: '2 kg de riz' },
        },
        expect.any(AbortSignal),
      );
      expect(notify).toHaveBeenCalledOnce();
      expect(shop.read()).toMatchObject({
        revision: 6,
        items: [{ label: 'privé' }],
        others: [
          {
            listId: 'default',
            items: [
              { id: old!.id, label: 'socks', checked: true },
              { id: manual!.id, label: 'sirop', aisle: 'Boissons', manualAisle: true },
              { label: 'socks', checked: false, aisle: 'Vêtements' },
              { label: '2 kg de riz', aisle: 'Épicerie' },
            ],
          },
        ],
      });
      expect(shop.read().others[0]?.items[2]?.id).not.toBe(old!.id);
    } finally {
      store.close();
    }
  });

  it('does not ask about later additions when resuming an already saved message', async () => {
    const store = openBotStore(':memory:');
    try {
      const botId = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      store.createBot({ id: botId, name: 'Moka', createdAt });
      const message = store.appendMessage({
        id: crypto.randomUUID(),
        botId,
        createdAt,
        role: 'user',
        sourceDeviceId: hostDeviceId,
        screenshotId: null,
        content: '/courses lait',
      });
      const chat = shoppingChat(store, message);
      if (!chat || !('add' in chat)) throw new Error('Expected an addition');
      store.shopping.setClassifier(async () => ({ p0: 'Produits frais' }));
      const saved = await chat.add();
      expect(saved.reply).not.toContain('rayon');
      store.shopping.update({ type: 'add', labels: ['confettis'] });
      expect(await chat.add()).toEqual(saved);
      store.shopping.update({ type: 'create', name: 'Marché', revision: 2 });
      expect(await chat.add()).toEqual(saved);
      expect(store.shopping.read().others[0]?.items).toHaveLength(2);
    } finally {
      store.close();
    }
  });

  it('uses the golem’s suggestions and accepts the owner’s answer without repeating the addition', async () => {
    const store = openBotStore(':memory:');
    try {
      const bot = crypto.randomUUID();
      store.createBot({ id: bot, name: 'Moka', createdAt: new Date().toISOString() });
      const classify = vi.fn();
      store.shopping.setClassifier(classify);
      const tools = createPluginsMcp(store, 'http://127.0.0.1');
      const route = tools.attach(bot, hostDeviceId)!;
      const call = (name: string, args: object) =>
        tools.answer(
          bot,
          {
            id: 1,
            method: 'tools/call',
            params: { name, arguments: { listId: 'default', ...args } },
          },
          route.turn,
        );
      const response = await call('shopping_add_items', {
        revision: 0,
        labels: ['slips', 'confettis'],
        aisles: ['Vêtements', 'inconnu'],
      });
      expect(response).toMatchObject({
        result: {
          isError: false,
          content: [{ text: expect.stringMatching(/unclassified.*confettis/) }],
        },
      });
      expect(classify).not.toHaveBeenCalled();
      expect(route.receipt.shoppingListId).toBe('default');
      const [first, second] = store.shopping.read().items;
      expect(first?.aisle).toBe('Vêtements');
      expect(second?.aisle).toBeUndefined();
      await call('shopping_edit_item', {
        revision: 1,
        id: second!.id,
        label: second!.label,
        aisle: 'Autres articles',
      });
      expect(store.shopping.read()).toMatchObject({
        revision: 2,
        items: [first, { id: second!.id, aisle: 'Autres articles', manualAisle: true }],
      });
    } finally {
      store.close();
    }
  });

  it('leaves concurrent edits alone and rechecks access before writing', async () => {
    const store = openBotStore(':memory:');
    try {
      const shop = store.shopping;
      shop.setClassifier(async () => ({ p0: 'Vêtements', p1: 'Épicerie' }));
      const pending = shop.change(add, owner);
      shop.update({ type: 'add', labels: ['lait'] });
      expect(await pending).toContain('changé');
      const authorized = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
      expect(await shop.change(add, { authorized })).toContain('annulée');
      const controller = new AbortController();
      const cancelled = shop.change(add, { ...owner, signal: controller.signal });
      controller.abort();
      expect(await cancelled).toContain('annulée');
      expect(shop.read().items.map((i) => i.label)).toEqual(['lait']);
    } finally {
      store.close();
    }
  });

  it('still asks before saving a phrase flagged as a non-product', async () => {
    const store = openBotStore(':memory:');
    try {
      const shop = store.shopping;
      shop.update({ type: 'add', labels: ['compotes'] });
      const before = shop.read();
      const notify = vi.fn();
      shop.watch(notify);
      const api = vi.fn(async (url: string) =>
        url.endsWith('/api/tags')
          ? tags()
          : Response.json({
              message: {
                content: JSON.stringify({ p0: 'Boulangerie', p1: 'CHECK' }),
              },
            }),
      );
      shop.setClassifier(localShoppingClassifier('auto', api));
      const result = await shop.change(
        { type: 'add', labels: ['pain', 'bonne journée'] },
        { ...owner, request: 'Courses : du pain, bonne journée.' },
      );
      expect(result).toContain('bonne journée');
      expect(shop.read()).toEqual(before);
      expect(notify).not.toHaveBeenCalled();
      expect(api).toHaveBeenCalledTimes(2);
    } finally {
      store.close();
    }
  });

  it('saves the entire batch once without guessed categories if classification fails', async () => {
    const store = openBotStore(':memory:');
    try {
      const shop = store.shopping;
      const classify = vi.fn(async () => {
        throw new Error('private data');
      });
      const report = vi.fn();
      const notify = vi.fn();
      shop.watch(notify);
      shop.setClassifier(classify, report);
      expect(
        await shop.change(add, { ...owner, request: 'Courses : socks, 2 kg de riz' }),
      ).toMatchObject({ revision: 1 });
      expect(notify).toHaveBeenCalledOnce();
      expect(report).toHaveBeenCalledExactlyOnceWith('request failed');
      expect(shop.read().items.map((i) => [i.label, i.aisle])).toEqual([
        ['socks', undefined],
        ['2 kg de riz', undefined],
      ]);
      shop.update({ type: 'agents', agents: false });
      await shop.change(add, owner);
      expect(classify).toHaveBeenCalledOnce();
    } finally {
      store.close();
    }
  });

  it('saves on a classifier timeout but still respects cancellation and access changes', async () => {
    const store = openBotStore(':memory:');
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    try {
      const shop = store.shopping;
      const report = vi.fn();
      shop.setClassifier(async () => {
        deadline.abort();
        return { p0: 'Vêtements', p1: 'Épicerie' };
      }, report);
      await shop.change(add, owner);
      expect(report).toHaveBeenCalledExactlyOnceWith('timeout');
      expect(shop.read().items.map((i) => i.aisle)).toEqual([undefined, undefined]);
      const authorized = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
      expect(await shop.change(add, { authorized })).toContain('annulée');
      const controller = new AbortController();
      const pending = shop.change(add, { ...owner, signal: controller.signal });
      controller.abort();
      expect(await pending).toContain('annulée');
      expect(shop.read().revision).toBe(1);
    } finally {
      timeout.mockRestore();
      store.close();
    }
  });

  it('leaves only uncertain items unclassified and preserves explicit choices on later additions', async () => {
    const store = openBotStore(':memory:');
    try {
      const shop = store.shopping;
      shop.setClassifier(async () => ({ p0: 'Autres articles', p1: 'Épicerie' }));
      await shop.change(add, owner);
      const [first, second] = shop.read().items;
      expect(first?.aisle).toBeUndefined();
      expect(second?.aisle).toBe('Épicerie');
      shop.update({
        type: 'edit',
        id: first!.id,
        label: first!.label,
        revision: 1,
        aisle: 'Autres articles',
      });
      await shop.change(add, owner);
      expect(shop.read().items[0]).toMatchObject({ aisle: 'Autres articles', manualAisle: true });
    } finally {
      store.close();
    }
  });

  const input = {
    request: 'Ajoute du yaourt et des chaussettes',
    current: [{ label: 'lait', aisle: 'Produits frais' as const }],
    add: { p0: 'yaourt', p1: 'chaussettes' },
  };
  const tags = () => Response.json({ models: [{ name: 'qwen2.5:3b', size: 2000000000 }] });
  it('rediscovers the local model after a failed chat request', async () => {
    const api = vi.fn(async (url: string) =>
      url.endsWith('/api/tags') ? tags() : new Response(null, { status: 404 }),
    );
    const classify = localShoppingClassifier('auto', api);
    for (let i = 0; i < 2; i++) {
      await expect(classify(input, new AbortController().signal)).rejects.toThrow(
        'Ollama chat HTTP 404',
      );
    }
    expect(api.mock.calls.filter(([url]) => url.endsWith('/api/tags'))).toHaveLength(2);
  });

  it('caches /api/tags in memory for 60s and re-fetches once expired', async () => {
    vi.useFakeTimers();
    try {
      const api = vi.fn(async (url: string) =>
        url.endsWith('/api/tags')
          ? tags()
          : Response.json({
              message: { content: JSON.stringify({ p0: 'Produits frais', p1: 'Vêtements' }) },
            }),
      );
      const classifier = localShoppingClassifier('auto', api);
      expect(await classifier(input, new AbortController().signal)).toEqual({
        p0: 'Produits frais',
        p1: 'Vêtements',
      });
      vi.advanceTimersByTime(30_000);
      expect(await classifier(input, new AbortController().signal)).toEqual({
        p0: 'Produits frais',
        p1: 'Vêtements',
      });
      expect(api.mock.calls.map(([url]) => url)).toEqual([
        'http://127.0.0.1:11434/api/tags',
        'http://127.0.0.1:11434/api/chat',
        'http://127.0.0.1:11434/api/chat',
      ]);
      vi.advanceTimersByTime(31_000);
      expect(await classifier(input, new AbortController().signal)).toEqual({
        p0: 'Produits frais',
        p1: 'Vêtements',
      });
      expect(api.mock.calls.map(([url]) => url)).toEqual([
        'http://127.0.0.1:11434/api/tags',
        'http://127.0.0.1:11434/api/chat',
        'http://127.0.0.1:11434/api/chat',
        'http://127.0.0.1:11434/api/tags',
        'http://127.0.0.1:11434/api/chat',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('requests all keys in one generation and accepts a reordered reply', async () => {
    const api = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/tags')) return tags();
      const prompt = JSON.parse(String(init?.body));
      expect(JSON.parse(prompt.messages[1].content)).toEqual(input);
      expect(prompt.format.required).toEqual(['p0', 'p1']);
      expect(prompt.format.properties.p1.enum).toContain('CHECK');
      expect(prompt.format.properties.p0.enum).toContain('CHECK');
      expect(prompt.format.additionalProperties).toBe(false);
      return Response.json({
        message: { content: JSON.stringify({ p1: 'Vêtements', p0: 'Produits frais' }) },
      });
    });
    const output = await localShoppingClassifier('auto', api)(input, new AbortController().signal);
    expect(output).toEqual({ p0: 'Produits frais', p1: 'Vêtements' });
    expect(api.mock.calls.map(([url]) => url)).toEqual([
      'http://127.0.0.1:11434/api/tags',
      'http://127.0.0.1:11434/api/chat',
    ]);
  });
  it.each([
    { p1: 'Vêtements' },
    { p0: 'Produits frais', p1: 'Vêtements', extra: 'Épicerie' },
    { p0: 'Produits frais', p1: 'invalid' },
    { p0: 'ERROR', p1: 'Épicerie' },
    { p0: 'Produits frais', p2: 'Vêtements' },
  ])('rejects unusable classification %j', async (response) => {
    const api = async (url: string) =>
      url.endsWith('/api/tags')
        ? tags()
        : Response.json({ message: { content: JSON.stringify(response) } });
    await expect(
      localShoppingClassifier('auto', api)(input, new AbortController().signal),
    ).rejects.toThrow();
  });
  it('selects another installed completion model in auto and reports malformed output without labels', async () => {
    const store = openBotStore(':memory:');
    try {
      const api = vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/api/tags'))
          return Response.json({
            models: [
              { name: 'remote', size: 10, capabilities: ['completion'], remote_model: 'remote' },
              { name: 'embed', size: 10, capabilities: ['embedding'] },
              { name: 'custom:latest', size: 10, capabilities: ['completion'] },
            ],
          });
        expect(JSON.parse(String(init?.body)).model).toBe('custom:latest');
        return Response.json({ message: { content: 'private label' } });
      });
      const report = vi.fn();
      store.shopping.setClassifier(localShoppingClassifier('auto', api), report);
      await store.shopping.change(add, { ...owner, request: 'Courses : socks, 2 kg de riz' });
      expect(store.shopping.read().items.map((i) => i.label)).toEqual(add.labels);
      expect(report).toHaveBeenCalledExactlyOnceWith('Invalid shopping JSON');
    } finally {
      store.close();
    }
  });

  it('never sends the prompt to a remote model', async () => {
    const api = vi.fn(async () =>
      Response.json({ models: [{ name: 'qwen2.5:3b', size: 100, remote_host: 'cloud' }] }),
    );
    await expect(
      localShoppingClassifier('auto', api)(input, new AbortController().signal),
    ).rejects.toThrow('No local shopping model');
    expect(api).toHaveBeenCalledOnce();
  });
});
