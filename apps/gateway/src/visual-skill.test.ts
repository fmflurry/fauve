import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { AcpModelProvider } from './acp-provider.js';
import { createBrowserDriver } from './browser-driver.js';
import { createBrowserMcp } from './browser-mcp.js';
import { runChatTurn, type SteerTurn } from './chat-turn.js';
import type { ModelProvider } from './echo-provider.js';
import { openBotStore } from './store.js';
import { visualRequest } from './visual-skill.js';

describe('visual intent', () => {
  it.each([
    'Où se trouve le PNJ ?',
    'Montre moi ou se trouve le npc dans wow forever pour passer au dessus de 225 en ingénierie',
    'Où est Buzzek dans WoW ?',
    'Où trouver le maître de vol ?',
    'Where is the NPC?',
    'Il est où le PNJ ?',
    'Où se trouvent les PNJ de cette quête ?',
    'Show me the dungeon map',
  ])('requests a marked game map for %s', (text) => {
    expect(visualRequest(text)).toBe('game-map');
  });

  it.each([
    'Montre-moi les logs',
    'Montre-moi comment faire une capture d’écran',
    'Montre-moi les logs du générateur d’images',
    'Quel PNJ vend une carte ?',
    'Où est le PNJ ? Pas besoin de carte.',
    'Où est le PNJ ? Coordonnées uniquement.',
    'Where is the NPC? Coordinates only.',
    'Où se trouve le fichier des PNJ dans le code ?',
    'Où se trouve le PNJ ? Sans carte.',
    'Where is the NPC? Just the coordinates please.',
    'Traduis « où se trouve le PNJ ? »',
    'Explique `where is the NPC?`',
    'Montre-moi la liste des PNJ',
    'Quelle est la météo à Paris ?',
    'Où se trouve la gare ?',
  ])('keeps %s out of visual recovery', (text) => {
    expect(visualRequest(text)).toBeNull();
  });

  it('distinguishes questions about an attached picture from requests for a new one', () => {
    expect(visualRequest('Show me what is in this photo', true)).toBeNull();
    expect(visualRequest('Montre-moi le défaut sur cette image', true)).toBeNull();
    expect(visualRequest('Show me another photo of this car', true)).toBe('picture');
    expect(visualRequest('Où est ce PNJ ?', true)).toBe('game-map');
  });

  it.each([
    ['Montre-moi où cliquer pour exporter', 'walkthrough'],
    ['Show me what this camera looks like', 'picture'],
    ['Compare visuellement les deux écrans', 'comparison'],
    ['Envoie une capture d’écran du site', 'screenshot'],
    ['Fais une capture d’écran des logs', 'screenshot'],
  ])('selects the visual skill for %s', (text, kind) => {
    expect(visualRequest(text)).toBe(kind);
  });
});

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const coordinates = 'Gadgetzan, 52.3, 27.5.';
const image = 'Voici la carte.\nATTACH: {"path":"map.png"}';
const question = 'Où se trouve le PNJ dans WoW ?';

async function run(
  replies: string[],
  {
    content = question,
    browser = true,
    http = true,
    stopReason = 'end_turn',
    denyBrowser = false,
    redirect = false,
  } = {},
) {
  const root = mkdtempSync(path.join(tmpdir(), 'fauve-visual-'));
  const botId = crypto.randomUUID();
  const workspaceRoot = path.join(root, 'workspace');
  const dir = path.join(workspaceRoot, botId);
  const acp = path.join(root, 'acp');
  const store = openBotStore(path.join(root, 'test.sqlite'));
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'map.png'), PNG.sync.write(new PNG({ width: 10, height: 10 })));
    writeFileSync(path.join(dir, 'bad.png'), 'broken');
    writeFileSync(path.join(dir, 'notes.txt'), coordinates);
    store.createBot({
      id: botId,
      name: 'Atlas',
      createdAt: new Date().toISOString(),
      capabilities: browser ? ['browser'] : [],
    });
    const agent = new AcpModelProvider({
      command: process.execPath,
      args: [fixture],
      root: acp,
      env: {
        FAKE_ACP_STEER: redirect ? '1' : '0',
        FAKE_ACP_HTTP_MCP: http ? '1' : '0',
        FAKE_ACP_REPLIES: JSON.stringify(replies.map((reply) => ({ reply, stopReason }))),
        FAKE_ACP_USAGE: JSON.stringify({ inputTokens: 10, outputTokens: 2, totalTokens: 12 }),
      },
    });
    const driver = createBrowserDriver(root, async () => {
      throw new Error('unexpected navigation');
    });
    const browserMcp = createBrowserMcp(driver, 'http://127.0.0.1:9');
    let steer: SteerTurn | undefined;
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        if (denyBrowser) {
          const denied = await browserMcp.answer(
            botId,
            {
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: 'browser_open', arguments: { url: 'https://example.com' } },
            },
            turn.browserMcp?.url.split('/').at(-1),
          );
          expect(JSON.stringify(denied)).toContain('did not allow');
        }
        for await (const chunk of agent.complete(turn)) {
          if (redirect && chunk === 'Working. ') {
            void steer?.({ requestId: crypto.randomUUID(), content: 'Finalement, sans carte.' });
          }
          yield chunk;
        }
      },
    };
    const events = await Array.fromAsync(
      runChatTurn(
        {
          store,
          provider,
          workspaceRoot,
          attachmentsRoot: path.join(root, 'attachments'),
          browserMcp,
          steerable: (_, send) => {
            steer = send;
            return () => {
              steer = undefined;
            };
          },
          ids: () => crypto.randomUUID(),
          clock: () => new Date(),
        },
        { botId, requestId: crypto.randomUUID(), content, steerable: true },
      ),
    );
    expect(events.at(-1)?.type).toBe('chat.done');
    const sessions = JSON.parse(
      readFileSync(path.join(acp, botId, 'fake-acp-sessions.json'), 'utf8'),
    ) as Record<string, { role: string; text: string }[]>;
    expect(Object.keys(sessions)).toHaveLength(1);
    const prompts = Object.values(sessions)
      .flat()
      .filter((row) => row.role === 'user')
      .map((row) => row.text);
    const usage = store.usageRecords({
      from: '2000-01-01T00:00:00.000Z',
      to: '2100-01-01T00:00:00.000Z',
      limit: 10,
    })?.records;
    return { prompts, messages: store.listMessages(botId) ?? [], usage, events };
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
}

describe('visual delivery in an ACP chat', () => {
  it.each([
    coordinates,
    'Gadgetzan. Tu veux la carte ?',
    'Voici la carte.\nATTACH: {"path":"missing.png"}',
    'Voici la carte.\nATTACH: {"path":"bad.png"}',
    'ATTACH: {"path":"notes.txt"}',
  ])('asks once for the missing image after %s', async (first) => {
    const { prompts, messages, usage, events } = await run([first, image]);
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain('Skill visual_evidence');
    expect(prompts[0]).toContain('forScreenshot: true');
    expect(prompts[1]).toContain('no image reached the chat');
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(events.filter((e) => e.type === 'chat.message')).toHaveLength(0);
    expect(events.flatMap((e) => (e.type === 'chat.delta' ? [e.delta] : []))).toEqual([
      'Voici la carte.',
    ]);
    expect(messages.at(-1)?.attachments?.at(-1)).toMatchObject({ kind: 'image', name: 'map.png' });
    expect(messages.at(-1)?.content).toBe('Voici la carte.');
    expect(usage).toMatchObject([{ totalTokens: 24 }]);
  });

  it('accepts a verified image on the first attempt without duplicating it', async () => {
    const { prompts, messages } = await run([image]);
    expect(prompts).toHaveLength(1);
    expect(messages).toHaveLength(2);
    expect(messages.at(-1)?.attachments).toHaveLength(1);
  });

  it('keeps the answer with the map when the correction only sends a file', async () => {
    const { messages } = await run([coordinates, 'ATTACH: {"path":"map.png"}']);
    expect(messages).toHaveLength(2);
    expect(messages.at(-1)?.content).toBe(coordinates);
    expect(messages.at(-1)?.attachments).toHaveLength(1);
  });

  it('reports the missing map after one unsuccessful correction', async () => {
    const { prompts, messages } = await run([coordinates, 'Le site est indisponible.']);
    expect(prompts).toHaveLength(2);
    expect(messages.at(-1)?.content).toContain('Le site est indisponible.');
    expect(messages.at(-1)?.content).toContain('Aucune carte');
  });

  it.each([{ browser: false }, { http: false }, { stopReason: 'max_tokens' }])(
    'respects capability and limit boundaries %o',
    async (options) => {
      const { prompts } = await run([coordinates], options);
      expect(prompts).toHaveLength(1);
    },
  );

  it('does not retry after an ACP permission refusal', async () => {
    const { prompts, messages } = await run([], { content: question + ' ASK' });
    expect(prompts).toHaveLength(1);
    expect(messages.at(-1)?.content).toContain('permission:');
  });

  it('respects the browser gate even when ACP reports normal completion', async () => {
    const { prompts, messages } = await run([coordinates], { denyBrowser: true });
    expect(messages.at(-1)?.content).toContain('refusée');
    expect(prompts).toHaveLength(1);
  });

  it('drops the original visual requirement when the owner redirects the turn', async () => {
    const { prompts, messages } = await run([], {
      content: question + ' WAIT_STEER',
      redirect: true,
    });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('Finalement, sans carte.');
    expect(messages.at(-1)?.content).not.toContain('Aucune carte');
  });

  it('checks product image delivery in the same way as game maps', async () => {
    const { prompts, messages } = await run(['It is a compact camera.', 'Image unavailable.'], {
      content: 'Show me what this camera looks like.',
    });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('exact item');
    expect(messages.at(-1)?.content).toContain('No image');
  });

  it('lets the golem ask which NPC the owner means', async () => {
    const { prompts, messages } = await run(['Quel PNJ et quel jeu ?']);
    expect(prompts).toHaveLength(1);
    expect(messages.at(-1)?.content).toBe('Quel PNJ et quel jeu ?');
  });

  it('skips the skill and the correction for text only', async () => {
    const { prompts, messages } = await run([coordinates], { content: question + ' Sans carte.' });
    expect(prompts[0]).not.toContain('Skill visual_evidence');
    expect(prompts).toHaveLength(1);
    expect(messages.at(-1)?.content).toBe(coordinates);
  });
});
