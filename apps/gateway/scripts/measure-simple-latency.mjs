import { randomUUID as id } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { TextDecoderStream } from 'node:stream/web';
import { parseBotStreamEvent } from '@fauve/shared';
import { agentCatalog } from '../dist/agent-catalog.js';
import { createBrowserDriver } from '../dist/browser-driver.js';
import { launchChromiumPage } from '../dist/playwright-page.js';
import { createBrowserMcp } from '../dist/browser-mcp.js';
import { acpRoot } from '../dist/select-provider.js';
import { createGatewayServer } from '../dist/server.js';
import { openBotStore } from '../dist/store.js';
import { WarmAgents } from '../dist/warm-agents.js';

if (process.argv[2] !== '--live') throw Error('Run with --live to send real Vibe requests');
const questions = [
  'Qui est president du banhladesh ?',
  'Pourquoi le ciel est bleu ?',
  'Combien font 17 fois 23 ?',
  'Quelle est la capitale du Japon ?',
  'Traduis bonsoir en espagnol',
  'C’est quoi une éclipse solaire ?',
  'Qui est le Premier ministre du Canada ?',
  'How many minutes are in two hours?',
  'Quel est le symbole chimique du fer ?',
  'Qui a peint la Joconde ?',
  'Dis moi en plus sur le président turque',
  'Parle-moi du mont Fuji',
  'Comment fonctionne une éclipse solaire ?',
  'Tell me more about the mayor of London',
  '¿Cuál es la capital de Japón?',
  '日食の仕組みを教えて',
  'كم يساوي 17 ضرب 23؟',
  'Wer hat die Mona Lisa gemalt?',
  'Türkiye cumhurbaşkanı hakkında daha fazla bilgi ver',
  '日本的首都是哪里？',
  'Qual é a capital do Japão?',
  'Quanto fa 17 per 23?',
];
const root = acpRoot(process.env);
class TimedPool extends WarmAgents {
  prepareWorker(...args) {
    const ready = super.prepareWorker(...args);
    this.worker ??= ready.then(
      () => performance.now(),
      () => null,
    );
    return ready;
  }

  prepareRouter(...args) {
    const ready = super.prepareRouter(...args);
    this.router ??= ready.then(
      () => performance.now(),
      () => null,
    );
    return ready;
  }
}
const warm = new TimedPool({ max: 3, idleMs: 90000 });
const agents = agentCatalog(process.env, root, warm);
const provider = agents.resolve('vibe').provider;
if (!provider) throw Error('Vibe not installed');
const leadMs = Number(process.argv[3] ?? 3000);
if (!Number.isInteger(leadMs) || leadMs < 0 || leadMs > 30000) throw Error('Invalid lead time');
const effort = process.argv.includes('--low') ? 'low' : 'fauve-auto';
const fresh = process.argv.includes('--fresh');
const picks = process.argv
  .slice(4)
  .filter((value) => value !== '--low' && value !== '--fresh')
  .map(Number);
for (const index of picks.length ? picks : questions.keys()) {
  const content = questions[index];
  if (!content) throw Error('Invalid question index');
  warm.worker = warm.router = undefined;
  const botId = id();
  const store = openBotStore(':memory:');
  const at = new Date().toISOString();
  store.createBot({
    id: botId,
    name: 'Jeff',
    templateId: 'coder',
    createdAt: at,
    capabilities: ['bots', 'browser', 'computer', 'board'],
    description: 'Réponds en français.',
  });
  store.updateBot(botId, {
    agent: 'vibe',
    effort,
    model: 'mistral-5-0-flash',
  });
  store.writeSettings({ companionId: botId });
  const filler = (size) =>
    Array.from(
      { length: 120 },
      (_, i) => 'Fictional library ' + i + ' has a reading room on floor ' + (i % 6) + '.',
    )
      .join('\n')
      .slice(0, size);
  store.writeSharedMemory(filler(4508), at);
  for (const [name, size] of [
    ['index-books', 1000],
    ['list-libraries', 869],
  ]) {
    store.saveSkill({ name, body: filler(size), createdAt: at });
    store.enableSkill(botId, name);
  }
  if (!fresh) {
    const previous = store.openSession(
      { id: id(), botId, kind: 'worker', title: 'Calendar', intent: '' },
      at,
    );
    store.updateSessionCard(
      previous.id,
      { done: true, progress: 'Done', question: null, entities: [], notes: [] },
      at,
    );
  }
  const browser = createBrowserDriver(path.join(root, botId, 'browser'), launchChromiumPage);
  const browserMcp = {};
  const server = createGatewayServer({
    store,
    agents,
    provider,
    browserMcp,
    corsOrigin: 'http://localhost:4200',
    ids: id,
    clock: () => new Date(),
    rateLimitMax: 1000,
    rateLimitWindowMs: 10000,
    bodyLimitBytes: 65536,
    sessionPruneMs: 0,
    orchestrationOn: true,
    autonomousOn: true,
    providerFallbackOn: false,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  Object.assign(browserMcp, createBrowserMcp(browser, origin));
  const url = origin + '/v1';
  const bot = url + '/bots/' + botId;
  const abort = new globalThis.AbortController();
  const signal = globalThis.AbortSignal.any([abort.signal, globalThis.AbortSignal.timeout(60000)]);
  try {
    const stream = await globalThis.fetch(url + '/events', { signal });
    if (!stream.ok) throw Error('events ' + stream.status);
    if (leadMs) {
      await (await globalThis.fetch(bot + '/sessions?prepare=1', { signal })).text();
      await delay(leadMs);
    }
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    const post = await globalThis.fetch(bot + '/messages', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, requestId: id() }),
    });
    if (!post.ok) throw Error('message rejected ' + post.status);
    await post.text();
    const routedMs = elapsed();
    let buffer = '';
    let doneMs, replyId, firstMs;
    let busy = false;
    outer: for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      for (const frame of frames) {
        if (!frame.startsWith('data: ')) continue;
        const { data: event } = parseBotStreamEvent(JSON.parse(frame.slice(6)));
        if (event?.type !== 'bot.turns' || event.botId !== botId) continue;
        if (event.turns.length) busy = true;
        if (!firstMs && event.turns.some((t) => t.preview?.length >= 8)) firstMs = elapsed();
        if (event.reply) {
          replyId = event.reply.messageId;
          doneMs = elapsed();
          break outer;
        }
        if (busy && !event.turns.length) break outer;
      }
    }
    const rows = store.listMessages(botId);
    const user = rows[0];
    const answer = rows.find((row) => row.id === replyId);
    const route = store.routeOf(user.id);
    const [worker, router] = await Promise.all([warm.worker, warm.router]);
    const session = store.getSession(route.sessionId);

    process.stdout.write(
      JSON.stringify({
        content,
        index,
        effort,
        leadMs,
        fresh,
        routedMs,
        workerReadyMs: worker ? Math.round(worker - start) : null,
        routerReadyMs: router ? Math.round(router - start) : null,
        by: route?.by,
        reason: route?.evidence,
        firstMs: firstMs ?? doneMs,
        doneMs,
        sessionState: session?.state,
        sessionDone: session?.done,
        answer: answer?.content,
      }) + '\n',
    );
    if (
      !doneMs ||
      session?.state !== 'idle' ||
      !session.done ||
      answer?.role !== 'assistant' ||
      !answer.content.trim()
    )
      throw Error('Check reply');
  } catch (error) {
    process.stderr.write('Failed sample ' + index + ': ' + error.message + '\n');
    process.exitCode = 1;
  } finally {
    abort.abort();
    warm.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await browser.close();
    store.close();
    rmSync(path.join(root, botId), { recursive: true, force: true });
  }
}
