import * as questionSources from './question-source.js';
import { autoEffortId, type AutoEffort } from './auto-effort.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { browserEvidence } from './browser-sources.js';
import { createBrowserDriver } from './browser-driver.js';
import { createBrowserMcp } from './browser-mcp.js';
import { runChatTurn } from './chat-turn.js';
import { createDecisionGate } from './decision-gate.js';
import type { ModelProvider } from './echo-provider.js';
import { openBotStore } from './store.js';

const source = 'https://www.wow-professions.com/forever/npc/buzzek-bracketswing';
const question =
  'Où se trouve le PNJ dans WoW Forever pour passer au-dessus de 225 en ingénierie ?';
const repeat = 'WoW Forever, où est le PNJ pour passer 225 en ingénierie ?';
const botId = crypto.randomUUID();

describe('browser sources', () => {
  it.each([
    [autoEffortId, 'Who is the current mayor of London?', 'current', true, true],
    ['low', 'Dis moi en plus sur le président turque', 'profile', true, true],
    ['low', 'Explique-moi le rapport interne 2026', 'full', true, false],
    [autoEffortId, 'Tell me more about the confidential 2026 payroll', 'full', true, false],
    ['low', 'Parle-moi du mot de passe actuel', 'full', true, false],
    ['high', 'Dis moi en plus sur le président turque', 'profile', true, false],
    ['low', '¿Quién es el alcalde de Londres?', 'current', false, false],
    ['low', 'トルコの大統領についてもっと教えて', 'profile', false, false],
  ] as const)(
    'uses the brief public reader only for eligible requests (%s, %s)',
    async (effort, current, decision, autonomous, eligible) => {
      const store = openBotStore(':memory:');
      const read = vi.spyOn(questionSources, 'questionSource').mockResolvedValue('Verified source');
      const browserMcp = createBrowserMcp(
        createBrowserDriver('unused', async () => {
          throw Error('unexpected interactive browser');
        }),
        'http://127.0.0.1:9',
      );
      const seen: import('./echo-provider.js').ModelTurn[] = [];
      const provider: ModelProvider = {
        id: 'acp',
        async *complete(turn) {
          seen.push(turn);
          if (turn.question?.read) await turn.question.read(new URL(source));
          yield 'Details [here](' + source + ').';
        },
      };
      store.createBot({
        id: botId,
        name: 'Atlas',
        createdAt: new Date().toISOString(),
        capabilities: ['browser'],
      });
      store.updateBot(botId, { agent: 'vibe', effort });
      const chat = (content: string) =>
        Array.fromAsync(
          runChatTurn(
            {
              store,
              classifyQuestion: async () => decision,
              provider,
              browserMcp,
              agents: {
                has: () => true,
                list: () => [],
                resolve: () => ({ kind: 'ready', provider }),
              },
              gate: createDecisionGate({ now: Date.now, schedule: () => () => undefined }),
              autonomous: () => autonomous,
              ids: () => crypto.randomUUID(),
              clock: () => new Date(),
            },
            { botId, content, requestId: crypto.randomUUID() },
          ),
        );
      try {
        expect((await chat(current)).at(-1)?.type).toBe('chat.done');
        if (!eligible) {
          expect(seen).toHaveLength(1);
          expect(seen[0]?.question).toBeUndefined();
          expect(read).not.toHaveBeenCalled();
          return;
        }
        expect(seen[0]?.question).toMatchObject({ live: true, overview: decision === 'profile' });
        expect(read).toHaveBeenCalledOnce();
        expect(store.browserSources.hint(botId, current, new Date())?.text).toContain(source);
      } finally {
        read.mockRestore();
        store.close();
      }
    },
  );

  it('reuses the page behind the delivered marked image across a restart and forgets it on deletion', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fauve-sources-'));
    const db = path.join(dir, 'store.sqlite');
    let store = openBotStore(db);
    store.createBot({
      id: botId,
      name: 'Atlas',
      createdAt: new Date().toISOString(),
      capabilities: ['browser'],
    });
    store.updateBot(botId, { effort: autoEffortId });
    let address = 'about:blank';
    const driver = createBrowserDriver(
      path.join(dir, 'profiles'),
      async () => ({
        goto: async (url) => {
          address = url;
        },
        url: () => address,
        title: async () => 'Example',
        text: async () => 'Buzzek',
        screenshot: async () => PNG.sync.write(new PNG({ width: 200, height: 200 })),
        click: async () => {},
        fill: async () => {},
        close: async () => {},
      }),
      async () => false,
    );
    const browserMcp = createBrowserMcp(driver, 'http://127.0.0.1:9');
    const prompts: string[] = [];
    const levels: (AutoEffort | undefined)[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        prompts.push(turn.context ?? '');
        levels.push(turn.autoEffort);
        if (prompts.length > 1) {
          yield 'Done';
          return;
        }
        const tool = async (name: string, args: Record<string, unknown>) => {
          const response = (await browserMcp.answer(
            botId,
            { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
            turn.browserMcp?.url.split('/').at(-1),
          )) as { result: { isError: boolean; content: { text: string }[] } };
          expect(response.result.isError).toBe(false);
          return response.result.content[0]?.text ?? '';
        };
        await tool('browser_open', { url: source, forScreenshot: true });
        const shot = await tool('browser_screenshot', {});
        const captureId = shot.match(/captureId "([^"]+)"/)?.[1];
        await tool('browser_open', { url: 'https://www.wowhead.com/classic/npc=123/other' });
        const marked = await tool('browser_screenshot', { captureId, circle: { x: 52, y: 27 } });
        yield 'Voici la carte.\n' + marked.split('\n').at(-1);
      },
    };
    const chat = (content: string) =>
      Array.fromAsync(
        runChatTurn(
          {
            store,
            provider,
            browserMcp,
            gate: createDecisionGate({ now: Date.now, schedule: () => () => undefined }),
            autonomous: () => true,
            ids: () => crypto.randomUUID(),
            clock: () => new Date(),
            workspaceRoot: path.join(dir, 'workspace'),
            attachmentsRoot: path.join(dir, 'attachments'),
          },
          { botId, content, requestId: crypto.randomUUID() },
        ),
      );
    try {
      const last = (await chat(question)).at(-1);
      if (last?.type !== 'chat.done') throw new Error(JSON.stringify(last));
      expect(last.assistantMessage.attachments).toHaveLength(1);
      expect(prompts[0]).not.toContain(source);
      store.close();
      store = openBotStore(db);
      await chat(repeat);
      expect(prompts[1]).toContain(source);
      expect(prompts[1]).not.toContain('npc=123');
      const hints = store.browserSources;
      expect(levels).toEqual(['high', 'low']);
      expect(hints.hint(botId, repeat, new Date())?.kind).toBe('page');
      const other = 'Où se trouve le PNJ WoW Forever pour passer 225 en alchimie ?';
      const related = hints.hint(botId, other, new Date());
      expect(related?.kind).toBe('site');
      expect(related?.text).toContain('wow-professions.com');
      expect(related?.text).not.toContain('buzzek');
      await chat(other);
      expect(levels.at(-1)).toBe('high');
      expect(prompts.at(-1)).not.toContain(source);
      expect(hints.hint(botId, 'Où est le PNJ dans Skyrim ?', new Date())).toBeNull();
      expect(hints.hint(crypto.randomUUID(), question, new Date())).toBeNull();
      expect(hints.hint(botId, question, new Date(Date.now() + 31 * 86400000))).toBeNull();
      store.saveSecret(
        'PRIVATE_NAME',
        { value: 'buzzek-bracketswing', botIds: [botId] },
        new Date().toISOString(),
      );
      await chat(repeat);
      expect(prompts.at(-1)).not.toContain(source);
      expect(levels.at(-1)).toBe('high');
      store.deleteSecret('PRIVATE_NAME');
      store.updateBot(botId, { effort: 'high' });
      await chat(repeat);
      expect(levels.at(-1)).toBeUndefined();
      store.updateBot(botId, { effort: autoEffortId });
      store.deleteMessage(last.assistantMessage.id);
      expect(hints.hint(botId, question, new Date())).toBeNull();
      await chat(repeat);
      expect(levels.at(-1)).toBe('high');
    } finally {
      store.close();
      await driver.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('requires a page opened this turn and a citation or actual visual delivery', () => {
    const evidence = browserEvidence();
    const message = (url: string) => ({
      id: crypto.randomUUID(),
      botId,
      role: 'assistant' as const,
      content: `[source](${url})`,
      createdAt: new Date().toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
      replyToId: null,
    });
    expect(evidence.delivered(message(source), undefined, false)).toBeNull();
    for (const url of [
      source + '?token=key',
      source + '#private',
      source.replace('www.', 'login@'),
      source.replace('.com/', '.com.example/'),
      'http://127.0.0.1/user',
      'https://www.wowhead.com/login',
    ]) {
      evidence.opened(url);
      expect(evidence.delivered(message(url), undefined, false)).toBeNull();
    }
    evidence.opened(source);
    expect(evidence.delivered(message(source), undefined, true)).toBeNull();
    expect(evidence.delivered(message(source), undefined, false)).toBe(source);
  });
});
