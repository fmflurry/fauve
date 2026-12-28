import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ServerEvent } from '@fauve/shared';
import { createBotsMcp } from './bots-mcp.js';
import { runChatTurn } from './chat-turn.js';
import { botIntro, type ModelProvider, type ModelTurn } from './echo-provider.js';
import { openBotStore } from './store.js';
import { ParallelStepPool, takeMatchingBatch, toolBatchingInstruction } from './tool-batch.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-tool-batch-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('toolBatchingInstruction', () => {
  it('is included in botIntro so every golem batches independent calls in one turn', () => {
    expect(botIntro({ botName: 'Security Fixer' })).toContain(toolBatchingInstruction);
    expect(toolBatchingInstruction).toMatch(/single turn/i);
    expect(toolBatchingInstruction).toMatch(/parallel/i);
  });
});

describe('ParallelStepPool and takeMatchingBatch', () => {
  it('runs independent async tasks concurrently and emits all events before drain settles', async () => {
    const emitted: string[] = [];
    const pool = new ParallelStepPool<string>((event) => emitted.push(event));
    const started: string[] = [];
    let releaseA!: () => void;
    let releaseB!: () => void;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const gateB = new Promise<void>((resolve) => {
      releaseB = resolve;
    });

    async function* job(name: string, gate: Promise<void>): AsyncGenerator<string> {
      started.push(name);
      yield `start:${name}`;
      await gate;
      yield `done:${name}`;
    }

    pool.launch(job('A', gateA));
    pool.launch(job('B', gateB));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(started).toEqual(['A', 'B']);
    expect(pool.size).toBe(2);

    releaseB();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(emitted).toContain('done:B');
    expect(emitted).not.toContain('done:A');

    releaseA();
    await pool.drain();
    expect(pool.size).toBe(0);
    expect(emitted).toContain('done:A');
  });

  it('isolates errors from one parallel task so sibling tasks still complete', async () => {
    const emitted: string[] = [];
    const errors: unknown[] = [];
    const pool = new ParallelStepPool<string>((event) => emitted.push(event));

    pool.launch(
      (async function* () {
        yield 'before-throw';
        throw new Error('boom');
      })(),
      (error) => errors.push(error),
    );
    pool.launch(
      (async function* () {
        await new Promise((resolve) => setTimeout(resolve, 10));
        yield 'sibling-ok';
      })(),
    );

    await pool.drain();
    expect(emitted).toEqual(['before-throw', 'sibling-ok']);
    expect(errors).toHaveLength(1);
  });

  it('coalesces matching queued steps while preserving non-matching order', () => {
    type Step = { kind: 'bot_ask'; id: number } | { kind: 'steer'; id: number };
    const queue: Step[] = [
      { kind: 'bot_ask', id: 1 },
      { kind: 'steer', id: 2 },
      { kind: 'bot_ask', id: 3 },
      { kind: 'bot_ask', id: 4 },
    ];
    const batch = takeMatchingBatch(
      queue,
      (item): item is Extract<Step, { kind: 'bot_ask' }> => item.kind === 'bot_ask',
    );
    expect(batch.map((item) => item.id)).toEqual([1, 3, 4]);
    expect(queue).toEqual([{ kind: 'steer', id: 2 }]);
  });
});

describe('parallel ask_bot tool calls in one assistant turn', () => {
  it('executes two independent ask_bot(wait: true) calls concurrently within a single turn', async () => {
    const store = openBotStore(path.join(scratch, `fauve-${crypto.randomUUID()}.sqlite`));
    const createdAt = '2026-12-11T10:00:00.000Z';
    const fixer = { id: 'fixer-1', name: 'Security Fixer', createdAt };
    const iris = { id: 'iris-1', name: 'Iris', createdAt };
    const atlas = { id: 'atlas-1', name: 'Atlas', createdAt };
    store.createBot(fixer);
    store.createBot(iris);
    store.createBot(atlas);

    const botsMcp = createBotsMcp('http://127.0.0.1:0');
    const startedTargets: string[] = [];
    const gates = new Map<string, () => void>();
    let fixerTurns = 0;

    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn: ModelTurn) {
        if (turn.botId === fixer.id) {
          fixerTurns += 1;
          const turnId = turn.route ?? '';
          const askA = botsMcp.answer(
            fixer.id,
            {
              id: 1,
              method: 'tools/call',
              params: {
                name: 'ask_bot',
                arguments: { bot: 'Iris', message: 'Check CVE-1', wait: true },
              },
            },
            turnId,
          );
          const askB = botsMcp.answer(
            fixer.id,
            {
              id: 2,
              method: 'tools/call',
              params: {
                name: 'ask_bot',
                arguments: { bot: 'Atlas', message: 'Check CVE-2', wait: true },
              },
            },
            turnId,
          );
          const deadline = Date.now() + 2_000;
          while (startedTargets.length < 2 && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          expect(startedTargets).toHaveLength(2);
          gates.get(atlas.id)?.();
          gates.get(iris.id)?.();
          const [resA, resB] = (await Promise.all([askA, askB])) as [
            { result: { content: { text: string }[] } },
            { result: { content: { text: string }[] } },
          ];
          expect(resA.result.content[0]?.text).toContain('Iris result');
          expect(resB.result.content[0]?.text).toContain('Atlas result');
          yield 'Both CVE checks completed in parallel in one turn.';
          return;
        }
        startedTargets.push(turn.botId ?? '');
        await new Promise<void>((resolve) => {
          gates.set(turn.botId ?? '', resolve);
        });
        yield turn.botId === iris.id ? 'Iris result' : 'Atlas result';
      },
    };

    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(
      {
        store,
        provider,
        botsMcp,
        ids: () => crypto.randomUUID(),
        clock: () => new Date(createdAt),
        sandboxRoot: path.join(scratch, 'sandbox'),
      },
      { botId: fixer.id, content: 'Audit both CVEs', requestId: 'req-parallel' },
    )) {
      events.push(event);
    }

    expect(fixerTurns).toBe(1);
    const done = events.find((event) => event.type === 'chat.done');
    expect(done?.type === 'chat.done' ? done.assistantMessage.content : '').toBe(
      'Both CVE checks completed in parallel in one turn.',
    );
    store.close();
  });
});
