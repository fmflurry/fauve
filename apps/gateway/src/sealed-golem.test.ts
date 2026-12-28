import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { sharedMcpScope } from '@fauve/shared';
import { botMcpServers, runChatTurn } from './chat-turn.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import { openBotStore, type BotStore } from './store.js';

const sharedGolem = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const ownerGolem = '11111111-2222-4333-8444-555555555555';
const memberId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const at = '2026-11-23T10:00:00.000Z';
const ownerSecret = 'The owner banks at Example Bank.';

let idCount = 0;
let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

class ContextProvider implements ModelProvider {
  readonly id = 'claude-code' as const;
  readonly turns: ModelTurn[] = [];
  async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
    this.turns.push(turn);
    yield 'Hello.';
  }
}

async function setup(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sealed-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  cleanup = async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  store.createBot({ id: sharedGolem, name: 'Nimbus', createdAt: at });
  store.createBot({ id: ownerGolem, name: 'Ledger', createdAt: at });
  store.writeSharedMemory(ownerSecret, at);
  store.createMember({ id: memberId, name: 'Ana', createdAt: at });
  store.updateMember(memberId, { permissions: ['golems.chat'], golemIds: [sharedGolem] });
  return store;
}

async function contextOf(store: BotStore, botId: string): Promise<string> {
  const provider = new ContextProvider();
  for await (const _event of runChatTurn(
    {
      store,
      provider,
      ids: () => `00000000-0000-4000-8000-${(++idCount).toString(16).padStart(12, '0')}`,
      clock: () => new Date(at),
    },
    { botId, content: 'hi', requestId: `req-${botId}` },
  )) {
    // drained
  }
  return provider.turns.map((turn) => turn.context ?? '').join('\n');
}

describe('a golem shared with a member', () => {
  it("never hears the owner's shared memory or the other golems", async () => {
    const store = await setup();
    const sealed = await contextOf(store, sharedGolem);
    expect(sealed).not.toContain(ownerSecret);
    expect(sealed).not.toContain('Ledger');
    const open = await contextOf(store, ownerGolem);
    expect(open).toContain(ownerSecret);
    expect(open).not.toContain('Nimbus');
  });

  it('gets only its own MCP servers, never the server-wide ones', async () => {
    const store = await setup();
    store.saveMcpServer(sharedMcpScope, {
      name: 'mail',
      command: '/usr/bin/true',
      args: [],
      env: {},
    });
    expect(botMcpServers(store, sharedGolem)).toEqual([]);
    expect(botMcpServers(store, ownerGolem).map((entry) => entry.server.name)).toEqual(['mail']);
  });

  it('cannot attach a file from the shared files', async () => {
    const store = await setup();
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sealed-files-'));
    const shared = path.join(dir, 'shared');
    await mkdir(shared, { recursive: true });
    await writeFile(path.join(shared, 'bank.txt'), ownerSecret);
    class AttachShared implements ModelProvider {
      readonly id = 'claude-code' as const;
      async *complete(): AsyncIterable<ModelChunk> {
        yield 'Here.\nATTACH: {"path": "bank.txt", "name": "bank.txt", "shared": true}';
      }
    }
    const events = [];
    for await (const event of runChatTurn(
      {
        store,
        provider: new AttachShared(),
        ids: () => `00000000-0000-4000-8000-${(++idCount).toString(16).padStart(12, '0')}`,
        clock: () => new Date(at),
        sharedRoot: shared,
        workspaceRoot: path.join(dir, 'workspace'),
        attachmentsRoot: path.join(dir, 'attachments'),
      },
      { botId: sharedGolem, content: 'send it', requestId: 'req-attach' },
    )) {
      events.push(event);
    }
    await rm(dir, { recursive: true, force: true });
    const done = events.find((event) => event.type === 'chat.done');
    expect(done?.type === 'chat.done' ? (done.assistantMessage.attachments ?? []) : null).toEqual(
      [],
    );
    expect(done?.type === 'chat.done' ? done.assistantMessage.content : '').toContain(
      'Shared files are not available to this agent.',
    );
  });
});
