// From the repository root, build @fauve/shared and compile @fauve/gateway first.
// This replay uses only synthetic data and never starts a model or a network server.
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { createBotsMcp } from '../dist/bots-mcp.js';
import { runChatTurn } from '../dist/chat-turn.js';
import { createPluginsMcp } from '../dist/plugins-mcp.js';
import { hostDeviceId, openBotStore } from '../dist/store.js';

const manifest = {
  format: 1,
  name: 'Recettes de cuisine',
  id: 'recettes',
  version: '1.0.0',
  description: 'Recettes de test',
  fields: Object.entries({
    titre: 'text',
    ingredients: 'text',
    instructions: 'multiline',
    favori: 'checkbox',
    tags: 'text',
    temps_minutes: 'number',
  }).map(([key, type]) => ({ key, label: key, type })),
  actions: [],
};
const steps = [
  '1. Préchauffer à 200 °C.',
  '2. Laver les carottes.',
  '3. Les découper.',
  '4. Ajouter le sel.',
  '5. Cuire 25-30 min.',
].join('\n');
const source =
  '**Carottes au four**\n- 600 g de carottes\n- Sel\n\n' + steps + '\n\n```fauve-ui\n{}\n```';
const content = 'Ajoute les carottes au four dans mon plugin de recettes.';
const times = { add: [], duplicate: [] };
let calls = 0;
for (let sample = 0; sample < 25; sample++) {
  const store = openBotStore(':memory:');
  try {
    const botId = id(),
      chef = id(),
      createdAt = new Date().toISOString();
    store.ensureHostDevice(createdAt);
    for (const [key, name] of [
      [botId, 'Guide'],
      [chef, 'Chef'],
    ])
      store.createBot({ id: key, name, createdAt });
    store.updateBot(botId, { effort: 'fauve-auto' });
    store.updateBot(chef, { effort: 'medium' });
    const read = () => store.userPlugins.read(manifest.id);
    assert.equal(store.userPlugins.change({ type: 'install', manifest }), null);
    assert.equal(
      store.userPlugins.change({
        type: 'grant',
        pluginId: manifest.id,
        revision: read().revision,
        botId: chef,
        allow: true,
      }),
      null,
    );
    for (let i = 0; i < 500; i++) {
      store.appendMessage({
        id: id(),
        botId,
        role: 'assistant',
        content: i === 0 ? source : '**Autre plat ' + i + '**\n- Eau\n- Sel\n1. Cuire 10 min.',
        createdAt,
        sourceDeviceId: null,
        screenshotId: null,
      });
    }
    const deps = {
      store,
      ids: id,
      clock: () => new Date(),
      autonomous: () => true,
      botsMcp: createBotsMcp('http://127.0.0.1:0'),
      pluginsMcp: createPluginsMcp(store, 'http://127.0.0.1:0'),
      provider: {
        id: 'acp',
        complete() {
          calls++;
          throw Error('Unexpected provider call');
        },
      },
    };
    const input = {
      botId,
      content,
      durable: true,
      voiceCall: 'worker',
      voiceCallId: id(),
      sourceDeviceId: hostDeviceId,
    };
    for (const kind of ['add', 'duplicate']) {
      const before = read().revision;
      const request = { ...input, requestId: id() };
      const start = performance.now();
      const events = await Array.fromAsync(runChatTurn(deps, request));
      times[kind].push(performance.now() - start);
      assert.equal(calls, 0);
      assert.equal(events.at(-1)?.type, 'chat.done');
      assert.equal(before === read().revision, kind === 'duplicate');
      assert.deepEqual(
        read().rows.map((row) => row.values),
        [
          {
            titre: 'Carottes au four',
            ingredients: '600 g de carottes, Sel',
            instructions: steps,
            favori: false,
            tags: 'carottes, four',
            temps_minutes: 30,
          },
        ],
      );
    }
  } finally {
    store.close();
  }
}
function summary(ms) {
  const sorted = ms.toSorted((a, b) => a - b);
  const percentile = (p) => sorted[Math.ceil(p * ms.length) - 1];
  return { median: percentile(0.5), p95: percentile(0.95), samples: ms };
}
process.stdout.write(
  JSON.stringify(
    {
      node: process.version,
      unit: 'ms',
      calls,
      add: summary(times.add),
      duplicate: summary(times.duplicate),
    },
    null,
    2,
  ) + '\n',
);
