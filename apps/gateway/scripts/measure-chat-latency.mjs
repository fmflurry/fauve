import { randomUUID as id } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { TextDecoderStream } from 'node:stream/web';
import { parseBotStreamEvent } from '@fauve/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { openBotStore } from '../dist/store.js';
import { createGatewayServer } from '../dist/server.js';
import { agentCatalog } from '../dist/agent-catalog.js';
import { WarmAgents } from '../dist/warm-agents.js';

// Uses the host's Claude Code account. Each sample has an empty database,
// synthetic memory and an independent gateway listening on loopback.
if (process.argv[2] !== '--live')
  throw Error('Run with --live to send six questions to Claude Code');
const { AbortController, AbortSignal, fetch } = globalThis;
const warm = new WarmAgents({ max: 3, idleMs: 90000 });
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-latency-'));
try {
  const agents = agentCatalog(process.env, path.join(scratch, 'acp'), warm);
  const provider = agents.resolve('claude').provider;
  if (!provider) throw Error('missing agent');
  const questions = [
    "c'est quoi un jeu triple A ?",
    'Qu’est-ce qu’un trou noir ?',
    'C’est quoi une éclipse solaire ?',
    'C’est quoi un jeu de rôle ?',
    'What is an ecosystem?',
    "c'est quoi un jeu triple A ?",
  ];
  const at = new Date().toISOString();
  const filler = (chars) =>
    Array.from(
      { length: 150 },
      (_, i) =>
        'Example ' + i + ' of a fictional preference: library number ' + i + ' has a green door.',
    )
      .join('\n')
      .slice(0, chars);
  for (const [i, content] of questions.entries()) {
    const botId = id(),
      store = openBotStore(':memory:');
    store.createBot({
      id: botId,
      name: 'Atlas',
      createdAt: at,
      description: 'Réponds en français. Aucune action, aucun outil pour ce test.',
    });
    store.updateBot(botId, { agent: 'claude', effort: 'fauve-auto' });
    store.writeMemory(botId, filler(5151), at);
    store.writeSharedMemory(filler(4324), at);
    store.saveSkill({ name: 'index-books', body: filler(3049), createdAt: at });
    store.enableSkill(botId, 'index-books');
    for (let k = 0; k < 7; k++) store.saveSecret('TEST_' + k, { value: id(), allGolems: true }, at);
    for (const name of ['Iris', 'Flora', 'Max', 'Lola', 'Marc'])
      store.createBot({ id: id(), name, createdAt: at });
    const server = createGatewayServer({
      store,
      agents,
      provider,
      corsOrigin: 'http://localhost:4200',
      ids: id,
      clock: () => new Date(),
      rateLimitMax: 1000,
      rateLimitWindowMs: 10000,
      bodyLimitBytes: 65536,
      sessionPruneMs: 0,
      orchestrationOn: true,
      autonomousOn: false,
      providerFallbackOn: false,
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = 'http://127.0.0.1:' + server.address().port + '/v1';
    const bot = url + '/bots/' + botId,
      abort = new AbortController();
    try {
      const stream = await fetch(url + '/events', {
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(60000)]),
      });
      if (!stream.ok) throw Error('events ' + stream.status);
      const foreground = i !== 1;
      if (foreground) {
        await (await fetch(bot + '/sessions?prepare=1')).text();
        await delay(2000);
      }
      let first,
        preview,
        done,
        events = 0;
      const t = performance.now(),
        elapsed = () => Math.round(performance.now() - t);
      const post = await fetch(bot + '/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, requestId: id() }),
      });
      if (!post.ok) throw Error('message rejected ' + post.status);
      await post.text();
      let buffer = '';
      outer: for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
        buffer += chunk;
        const frames = buffer.split('\n\n');
        buffer = frames.pop();
        for (const frame of frames) {
          if (!frame.startsWith('data: ')) continue;
          const { data: event } = parseBotStreamEvent(JSON.parse(frame.slice(6)));
          if (event?.type !== 'bot.turns' || event.botId !== botId) continue;
          const p = event.turns[0]?.preview;
          if (p && p.length >= 8) {
            first ??= elapsed();
            preview ??= p;
            events++;
          }
          if (event.reply) {
            done = elapsed();
            first ??= done;
            break outer;
          }
        }
      }
      const row = store.listMessages(botId).at(-1);
      if (
        !done ||
        row.role !== 'assistant' ||
        !row.content ||
        row.content.includes('not signed in')
      )
        throw Error('No answer');
      process.stdout.write(
        JSON.stringify({ content, foreground, firstMs: first, doneMs: done, preview, events }) +
          '\n',
      );
    } finally {
      abort.abort();
      warm.clear();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      store.close();
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
