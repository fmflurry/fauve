import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { golemCapabilities, tabPilotId, type GolemCapability } from '@fauve/shared';
import { AcpModelProvider } from './acp-provider.js';
import { createBoardMcp } from './board-mcp.js';
import { createBotsMcp } from './bots-mcp.js';
import { createBrowserDriver } from './browser-driver.js';
import { createBrowserMcp } from './browser-mcp.js';
import { createTabHub } from './browser-tabs.js';
import { runChatTurn } from './chat-turn.js';
import { createComputerMcp } from './computer-mcp.js';
import { createComputerHub } from './computers.js';
import type { ModelProvider } from './echo-provider.js';
import { browserInstruction, computerInstruction, tabInstruction } from './model-context.js';
import { openBotStore } from './store.js';
import { createTabMcp } from './tab-mcp.js';
import { ensureTabPilot } from './tab-pilot.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-capabilities-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const golemId = '7a1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const peerId = '8b2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607';
const base = 'http://127.0.0.1:4937';

type Seen = { prompt: string; mcpServers: { name: string }[] };

async function opened(
  capabilities: readonly GolemCapability[],
  grant?: readonly GolemCapability[],
  who: 'scout' | 'tab pilot' = 'scout',
): Promise<Seen> {
  const dir = mkdtempSync(path.join(scratch, 'turn-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({
    id: golemId,
    name: 'Scout',
    createdAt: '2026-11-30T10:00:00.000Z',
    capabilities,
  });
  if (who === 'tab pilot') {
    ensureTabPilot(store, () => new Date('2026-11-30T10:00:00.000Z'));
    store.updateBot(tabPilotId, { capabilities });
  }
  store.createBot({ id: peerId, name: 'Scribe', createdAt: '2026-11-30T10:00:00.000Z' });
  const acp = new AcpModelProvider({
    command: process.execPath,
    args: [fixture],
    root: path.join(dir, 'acp'),
    env: { FAKE_ACP_HTTP_MCP: '1' },
    log: () => undefined,
  });
  let shown = '';
  const provider: ModelProvider = {
    id: 'acp',
    async *complete(turn) {
      for await (const chunk of acp.complete(turn)) {
        if (typeof chunk === 'string') {
          shown += chunk;
        }
      }
      yield 'ok';
    },
  };
  for await (const _event of runChatTurn(
    {
      store,
      provider,
      ids: () => crypto.randomUUID(),
      clock: () => new Date('2026-11-30T10:05:00.000Z'),
      browserMcp: createBrowserMcp(
        createBrowserDriver(path.join(dir, 'profiles'), async () => {
          throw new Error('no browser in this test');
        }),
        base,
      ),
      botsMcp: createBotsMcp(base),
      computerMcp: createComputerMcp(createComputerHub(), base),
      tabMcp: createTabMcp(createTabHub(), base),
      boardMcp: createBoardMcp(
        store,
        base,
        () => crypto.randomUUID(),
        () => new Date(),
      ),
    },
    {
      botId: who === 'tab pilot' ? tabPilotId : golemId,
      content: 'SHOW what you have',
      requestId: crypto.randomUUID(),
      ...(grant === undefined ? {} : { grant }),
    },
  )) {
    // drain
  }
  store.close();
  return JSON.parse(shown) as Seen;
}

const names = (seen: Seen): string[] => seen.mcpServers.map((server) => server.name).sort();

describe('the built-in servers of a golem', () => {
  it('gives a golem with bots only fauve-bots, and no browser, tab, or computer text', async () => {
    const seen = await opened(['bots']);
    expect(names(seen)).toEqual(['fauve-bots']);
    expect(seen.prompt).not.toContain(browserInstruction());
    expect(seen.prompt).not.toContain(tabInstruction());
    expect(seen.prompt).not.toContain(computerInstruction());
    expect(seen.prompt).not.toMatch(/fauve-(browser|tab|computer|board)/);
    expect(seen.prompt).toContain('ask_bot');
  });

  it('gives a golem with every capability every server and its text, but never the tabs', async () => {
    const seen = await opened(golemCapabilities);
    expect(names(seen)).toEqual(['fauve-board', 'fauve-bots', 'fauve-browser', 'fauve-computer']);
    expect(seen.prompt).toContain(browserInstruction());
    expect(seen.prompt).toContain(computerInstruction());
    expect(seen.prompt).not.toContain(tabInstruction());
    expect(seen.prompt).not.toContain('fauve-tab');
  });

  it('never gives the tabs to a golem a grant or an old stored tab names', async () => {
    const seen = await opened(golemCapabilities, ['tab' as GolemCapability]);
    expect(names(seen)).not.toContain('fauve-tab');
    expect(seen.prompt).not.toContain(tabInstruction());
  });

  it('gives Tab Pilot fauve-tab and its text, with no capability at all', async () => {
    const seen = await opened([], undefined, 'tab pilot');
    expect(names(seen)).toEqual(['fauve-tab']);
    expect(seen.prompt).toContain(tabInstruction());
    expect(seen.prompt).not.toContain(browserInstruction());
  });

  it('gives a golem with nothing no built-in server, and never names ask_bot', async () => {
    const seen = await opened([]);
    expect(names(seen)).toEqual([]);
    expect(seen.prompt).not.toContain('ask_bot');
    expect(seen.prompt).not.toMatch(/fauve-(bots|browser|tab|computer|board)/);
    expect(seen.prompt).toContain('tag that golem');
  });

  it('adds a server one turn was granted, such as the board for a sketch', async () => {
    const seen = await opened(['browser'], ['board']);
    expect(names(seen)).toEqual(['fauve-board', 'fauve-browser']);
    expect(seen.prompt).toContain(browserInstruction());
  });
});
