import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerEvent } from '@fauve/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { AcpModelProvider } from './acp-provider.js';
import { runChatTurn } from './chat-turn.js';
import { emptyGolemContext, type GolemContextState } from './context-store.js';
import { openBotStore, type BotStore } from './store.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-mid-compact-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const fixer = {
  id: 'sec-fixer-1',
  name: 'Security Fixer',
  createdAt: '2026-12-11T09:00:00.000Z',
};

const ctx = (patch: Partial<GolemContextState> = {}): GolemContextState => ({
  ...emptyGolemContext,
  ...patch,
});

describe('usage reports never interrupt an ACP prompt', () => {
  function seededStore(messageCount = 24): BotStore {
    const store = openBotStore(path.join(scratch, `fauve-${crypto.randomUUID()}.sqlite`));
    store.createBot(fixer);
    for (let index = 0; index < messageCount; index += 1) {
      store.appendMessage({
        id: crypto.randomUUID(),
        botId: fixer.id,
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: `${index % 2 === 0 ? 'Owner audit step' : 'Fixer findings'} ${index}: ${'details '.repeat(80)}`,
        createdAt: new Date(Date.UTC(2026, 11, 11, 9) + index * 1_000).toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
        replyToId: null,
      });
    }
    return store;
  }

  it.each([false, true])(
    'keeps the answer when final usage crosses the threshold before end_turn (routine=%s)',
    async (routine) => {
      const historySize = 6;
      const store = seededStore(historySize);
      if (routine) store.writeContext(fixer.id, ctx({ baseTokens: 10_000 }));
      const provider = new AcpModelProvider({
        command: process.execPath,
        args: [fixture],
        root: path.join(scratch, 'acp'),
        env: { FAKE_ACP_USED: '46000' },
        log: () => undefined,
      });
      const events: ServerEvent[] = [];
      const pushed: string[] = [];
      for await (const event of runChatTurn(
        {
          store,
          provider,
          pushReply: true,
          notify: (note) => pushed.push(note.body),
          ids: () => crypto.randomUUID(),
          clock: () => new Date('2026-12-11T10:00:00.000Z'),
          log: () => undefined,
        },
        { botId: fixer.id, content: 'SHOW the result', requestId: 'req-finished', routine },
      )) {
        events.push(event);
      }

      const rows = store
        .listMessages(fixer.id)!
        .slice(historySize)
        .filter((row) => row.role === 'assistant');
      store.close();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.content).toContain('"prompt":');
      expect(pushed).toEqual([rows[0]?.content]);
      expect(events.at(-1)).toMatchObject({ type: 'chat.done', assistantMessage: rows[0] });
      expect(events).not.toContainEqual(
        expect.objectContaining({ type: 'chat.status', status: 'Compacting context' }),
      );
    },
  );

  it.each([
    { routine: false, size: 400_000, used: 46_929 },
    { routine: false, size: 32_000, used: 27_600 },
    { routine: true, size: 200_000, used: 90_000 },
  ])(
    'finishes the tool batch and replies once at $used tokens (routine=$routine)',
    async ({ routine, size, used }) => {
      const store = seededStore();
      store.writeContext(fixer.id, ctx({ baseTokens: 10_000 }));
      const provider = new AcpModelProvider({
        command: process.execPath,
        args: [fixture],
        root: path.join(scratch, 'acp'),
        env: {
          FAKE_ACP_REPORTS: JSON.stringify([
            { used, size },
            { used: 99_000, sessionId: 'stale' },
          ]),
        },
        log: () => undefined,
      });
      const events: ServerEvent[] = [];
      const scheduled: string[] = [];
      for await (const event of runChatTurn(
        {
          store,
          provider,
          ids: () => crypto.randomUUID(),
          clock: () => new Date(fixer.createdAt),
          compactLater: (id) => {
            expect(events.at(-1)?.type).toBe('chat.done');
            scheduled.push(id);
          },
          log: () => undefined,
        },
        { botId: fixer.id, content: 'MID_TURN_GROW BUSY_BATCH', requestId: 'grow', routine },
      ))
        events.push(event);

      const replies = events.filter((event) => event.type === 'chat.done');
      expect(replies).toHaveLength(1);
      expect(JSON.parse(replies[0]?.assistantMessage.content ?? '{}')).toMatchObject({
        compacted: false,
      });
      expect(events).not.toContainEqual(expect.objectContaining({ status: 'Compacting context' }));
      expect(scheduled).toEqual(routine ? [] : [fixer.id]);
      expect(store.readContext(fixer.id).summary).toBeNull();
      if (!routine) {
        expect(store.readContext(fixer.id).windowTokens).toBe(size);
        expect(store.getAgentSession(fixer.id, null)?.usedTokens).toBe(used);
      }
      store.close();
    },
  );

  it('delivers the visual correction even when the previous prompt never ended a tool', async () => {
    const acp = new AcpModelProvider({
      command: process.execPath,
      args: [fixture],
      root: path.join(scratch, 'acp'),
      env: { FAKE_ACP_HTTP_MCP: '1', FAKE_ACP_USED: '46000' },
      log: () => undefined,
    });
    let text = '';
    for await (const chunk of acp.complete({
      botName: fixer.name,
      messages: [{ role: 'user', content: 'SHOW UNFINISHED_TOOL' }],
      browserMcp: {
        type: 'http',
        name: 'fauve-browser',
        url: 'http://127.0.0.1:9/browser-mcp',
        headers: [],
      },
      reviewVisual: async () => 'SHOW correction',
    })) {
      if (typeof chunk === 'string') text += chunk;
    }
    expect(text).toContain('SHOW correction');
  });

  it('ignores usage for the same session after the prompt response', async () => {
    const acp = new AcpModelProvider({
      command: process.execPath,
      args: [fixture],
      root: path.join(scratch, 'acp'),
      env: { FAKE_ACP_USED: '2000' },
      log: () => undefined,
    });
    let saved: number | null = null;
    for await (const _chunk of acp.complete({
      botName: fixer.name,
      messages: [{ role: 'user', content: 'SHOW LATE_USAGE' }],
      agentSession: {
        id: null,
        clear: () => undefined,
        save: (_id, state) => {
          saved = state?.inputTokens ?? null;
        },
      },
    })) {
      // Drain the prompt and its usage updates.
    }
    expect(saved).toBe(2_000);
  });
});
