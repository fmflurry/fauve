import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { claudeProjectFolder } from './agent-root-migration.js';
import { migrateGolemCapabilities } from './capability-migration.js';
import { openBotStore, type BotStore } from './store.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-cap-migration-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const ids = {
  chief: '10000000-0000-4000-8000-000000000001',
  quiet: '10000000-0000-4000-8000-000000000002',
  reader: '10000000-0000-4000-8000-000000000003',
  planner: '10000000-0000-4000-8000-000000000004',
  codex: '10000000-0000-4000-8000-000000000005',
  lost: '10000000-0000-4000-8000-000000000006',
  pilot: '10000000-0000-4000-8000-000000000007',
};
const at = '2026-11-20T10:00:00.000Z';

function legacyStore(dir: string): BotStore {
  const dbPath = path.join(dir, 'fauve.sqlite');
  const created = openBotStore(dbPath);
  for (const [name, id] of Object.entries(ids)) {
    created.createBot({ id, name: name === 'chief' ? 'Chef des Golems' : name, createdAt: at });
  }
  created.close();
  const db = new DatabaseSync(dbPath);
  db.exec('ALTER TABLE bots DROP COLUMN capabilities');
  db.close();
  return openBotStore(dbPath);
}

function reply(store: BotStore, botId: string): void {
  store.appendMessage({
    id: crypto.randomUUID(),
    botId,
    role: 'assistant',
    content: 'done',
    createdAt: at,
    sourceDeviceId: null,
    screenshotId: null,
  });
}

describe('migrateGolemCapabilities', () => {
  it('keeps what each golem used, everything when in doubt, and all for Chef des Golems', () => {
    const dir = mkdtempSync(path.join(scratch, 'run-'));
    const store = legacyStore(dir);
    const root = path.join(dir, 'acp');
    const legacy = path.join(dir, 'home', '.fauve', 'acp');
    const projects = path.join(dir, 'home', '.claude', 'projects');
    const profiles = path.join(dir, 'profiles');
    expect(store.getBot(ids.quiet)?.capabilities).toEqual(['bots', 'browser', 'computer', 'board']);
    expect(store.golemsWithoutCapabilities()).toHaveLength(7);

    for (const id of [ids.chief, ids.reader, ids.planner, ids.codex, ids.lost, ids.pilot]) {
      reply(store, id);
    }
    for (const id of [ids.reader, ids.planner, ids.lost, ids.pilot]) {
      store.updateBot(id, { agent: 'claude' });
    }
    store.updateBot(ids.codex, { agent: 'codex' });
    const readerLog = path.join(projects, claudeProjectFolder(path.join(legacy, ids.reader)));
    mkdirSync(readerLog, { recursive: true });
    writeFileSync(
      path.join(readerLog, 's1.jsonl'),
      '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__fauve-browser__browser_open"}]}}\n' +
        '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__fauve-board__add_cards"}]}}\n',
    );
    const plannerLog = path.join(projects, claudeProjectFolder(path.join(root, ids.planner)));
    mkdirSync(plannerLog, { recursive: true });
    writeFileSync(path.join(plannerLog, 's2.jsonl'), '{"type":"user"}\n');
    store.saveSkill({
      name: 'planner_tabs',
      body: 'Each morning, read my open onglets in Chrome and sort them.',
      createdAt: at,
    });
    store.enableSkill(ids.planner, 'planner_tabs', at);
    const pilotLog = path.join(projects, claudeProjectFolder(path.join(root, ids.pilot)));
    mkdirSync(pilotLog, { recursive: true });
    writeFileSync(path.join(pilotLog, 's3.jsonl'), '{"type":"user"}\n');
    store.insertApproval({
      id: crypto.randomUUID(),
      botId: ids.pilot,
      action: 'agent_computer_click',
      riskLevel: 'high',
      argsSummary: 'click',
      status: 'approved',
      createdAt: at,
      expiresAt: at,
      decidedAt: at,
    });
    mkdirSync(path.join(profiles, ids.pilot), { recursive: true });
    const lines: string[] = [];

    const decisions = migrateGolemCapabilities({
      store,
      agentRoots: [root, legacy],
      claudeProjects: projects,
      profilesRoot: profiles,
      log: (line) => lines.push(line),
    });

    const kept = Object.fromEntries(
      Object.entries(ids).map(([name, id]) => [name, store.getBot(id)?.capabilities]),
    );
    expect(kept).toEqual({
      chief: ['bots', 'browser', 'computer', 'board'],
      quiet: ['bots'],
      reader: ['bots', 'browser', 'board'],
      planner: ['bots'],
      codex: ['bots', 'browser', 'computer', 'board'],
      lost: ['bots', 'browser', 'computer', 'board'],
      pilot: ['bots', 'browser', 'computer'],
    });
    expect(decisions.map((decision) => decision.reason)).toEqual([
      'chief',
      'never replied',
      'used',
      'used',
      'unreadable logs',
      'unreadable logs',
      'used',
    ]);
    expect(lines.find((line) => line.includes('reader'))).toMatch(/keeps bots, browser, board/);

    store.updateBot(ids.codex, { capabilities: ['bots'] });
    expect(
      migrateGolemCapabilities({
        store,
        agentRoots: [root],
        claudeProjects: projects,
        profilesRoot: null,
        log: () => {},
      }),
    ).toEqual([]);
    expect(store.getBot(ids.codex)?.capabilities).toEqual(['bots']);
    store.close();
  });

  it('gives a golem created now bots only, with no migration to run', () => {
    const dir = mkdtempSync(path.join(scratch, 'new-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot({ id: ids.quiet, name: 'New', createdAt: at });
    expect(store.getBot(ids.quiet)?.capabilities).toEqual(['bots']);
    expect(store.golemsWithoutCapabilities()).toEqual([]);
    store.close();
  });
});
