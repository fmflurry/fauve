import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { runChatTurn } from './chat-turn.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const nimbus = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-01T10:00:00.000Z',
};
const cumulus = { ...nimbus, id: '7f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Cumulus' };
const later = { ...nimbus, id: '8f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Stratus' };
const createdAt = '2026-11-01T10:00:00.000Z';

const dirs: string[] = [];
const stores: BotStore[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
  stores.splice(0).forEach((store) => store.close());
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshFile(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-global-skills-'));
  dirs.push(dir);
  return path.join(dir, 'fauve.sqlite');
}

function open(file: string): BotStore {
  const store = openBotStore(file);
  stores.push(store);
  return store;
}

async function freshStore(): Promise<BotStore> {
  const store = open(await freshFile());
  store.createBot(nimbus);
  store.createBot(cumulus);
  return store;
}

const names = (store: BotStore, botId: string): string[] =>
  store.listEnabledSkills(botId).map((skill) => skill.name);

const linkCount = (file: string): number => {
  const db = new DatabaseSync(file);
  try {
    return Number(db.prepare('SELECT COUNT(*) AS n FROM bot_skills').get()?.['n'] ?? 0);
  } finally {
    db.close();
  }
};

describe('a skill on for all golems', () => {
  it('is on for every existing golem without a row in bot_skills', async () => {
    const file = await freshFile();
    const store = open(file);
    store.createBot(nimbus);
    store.createBot(cumulus);
    store.saveSkill({ name: 'tone', body: 'Be brief.', createdAt });
    store.saveSkill({ name: 'dates', body: 'ISO dates.', createdAt });

    expect(store.setSkillGlobal('tone', true)).toBe(true);

    expect(names(store, nimbus.id)).toEqual(['tone']);
    expect(names(store, cumulus.id)).toEqual(['tone']);
    expect(store.listEnabledSkills(nimbus.id)).toEqual([
      { name: 'tone', body: 'Be brief.', global: true },
    ]);
    expect(store.listSkills()).toEqual([
      { name: 'dates', body: 'ISO dates.' },
      { name: 'tone', body: 'Be brief.', global: true },
    ]);
    expect(linkCount(file)).toBe(0);
  });

  it('is on for a golem created after it was made global', async () => {
    const store = await freshStore();
    store.saveSkill({ name: 'tone', body: 'Be brief.', createdAt });
    store.setSkillGlobal('tone', true);

    store.createBot(later);

    expect(names(store, later.id)).toEqual(['tone']);
  });

  it('is listed once for a golem that also has it in bot_skills, and stays on after the switch goes off', async () => {
    const store = await freshStore();
    store.saveSkill({ name: 'tone', body: 'Be brief.', createdAt });
    store.saveSkill({ name: 'dates', body: 'ISO dates.', createdAt });
    store.enableSkill(nimbus.id, 'tone');
    store.enableSkill(nimbus.id, 'dates');
    store.setSkillGlobal('tone', true);

    expect(names(store, nimbus.id)).toEqual(['dates', 'tone']);
    expect(names(store, cumulus.id)).toEqual(['tone']);

    store.setSkillGlobal('tone', false);
    expect(names(store, nimbus.id)).toEqual(['dates', 'tone']);
    expect(names(store, cumulus.id)).toEqual([]);
    expect(store.listSkills().find((skill) => skill.name === 'tone')).toEqual({
      name: 'tone',
      body: 'Be brief.',
    });
  });

  it('refuses an unknown skill', async () => {
    const store = await freshStore();
    expect(store.setSkillGlobal('nope', true)).toBe(false);
  });

  it("counts a golem's USED SKILL report of a global skill", async () => {
    const store = await freshStore();
    store.saveSkill({ name: 'tone', body: 'Be brief.', createdAt });
    store.setSkillGlobal('tone', true);

    expect(store.recordSkillUses(cumulus.id, ['tone'], '2026-11-10T10:00:00.000Z')).toEqual([
      'tone',
    ]);
    expect(store.listEnabledSkills(cumulus.id)).toEqual([
      {
        name: 'tone',
        body: 'Be brief.',
        global: true,
        uses: 1,
        lastUsedAt: '2026-11-10T10:00:00.000Z',
      },
    ]);
  });

  it("makes a learned skill the owner's, so the idle sweep never takes it", async () => {
    const store = await freshStore();
    expect(
      store.learnSkill(nimbus.id, { name: 'nimbus__dates', body: 'ISO dates.', createdAt }, 20),
    ).toBe('learned');
    store.setSkillGlobal('nimbus__dates', true);

    expect(store.listSkills()).toEqual([
      { name: 'nimbus__dates', body: 'ISO dates.', global: true },
    ]);
    expect(store.deleteIdleLearnedSkills('2030-01-01T00:00:00.000Z')).toEqual([]);
    expect(names(store, cumulus.id)).toEqual(['nimbus__dates']);
  });

  it('is in the turn prompt of a golem created after it was made global', async () => {
    const store = await freshStore();
    store.saveSkill({ name: 'tone', body: 'Answer in one short sentence.', createdAt });
    store.setSkillGlobal('tone', true);
    store.createBot(later);
    const seen: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'openai-compatible',
      async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
        seen.push(turn);
        yield 'Done.';
      },
    };
    for await (const _event of runChatTurn(
      {
        store,
        provider,
        ids: () => crypto.randomUUID(),
        clock: () => new Date('2026-11-10T10:00:00.000Z'),
        log: () => undefined,
      },
      { botId: later.id, content: 'hello', requestId: crypto.randomUUID() },
    )) {
      // Drains the turn.
    }
    expect(JSON.stringify(seen[0])).toContain('Answer in one short sentence.');
  });
});

describe('the skills.global column', () => {
  it('is added to a database that lacks it, and keeps every skill off for all golems', async () => {
    const file = await freshFile();
    const first = openBotStore(file);
    first.createBot(nimbus);
    first.saveSkill({ name: 'tone', body: 'Be brief.', createdAt });
    first.enableSkill(nimbus.id, 'tone');
    first.close();
    const legacy = new DatabaseSync(file);
    legacy.exec('ALTER TABLE skills DROP COLUMN global');
    legacy.close();

    const store = open(file);
    store.createBot(cumulus);
    expect(store.listSkills()).toEqual([{ name: 'tone', body: 'Be brief.' }]);
    expect(names(store, cumulus.id)).toEqual([]);
    expect(store.setSkillGlobal('tone', true)).toBe(true);
    expect(names(store, cumulus.id)).toEqual(['tone']);
  });

  it('is kept as it is on a database an older build already gave it', async () => {
    const file = await freshFile();
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE skills (
        name TEXT PRIMARY KEY,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        global INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO skills (name, body, created_at, global) VALUES ('tone', 'Be brief.', '${createdAt}', 1);
      INSERT INTO skills (name, body, created_at) VALUES ('dates', 'ISO dates.', '${createdAt}');
    `);
    old.close();

    const store = open(file);
    store.createBot(nimbus);
    expect(names(store, nimbus.id)).toEqual(['tone']);
    store.close();
    stores.splice(stores.indexOf(store), 1);

    const again = open(file);
    expect(again.listSkills()).toEqual([
      { name: 'dates', body: 'ISO dates.' },
      { name: 'tone', body: 'Be brief.', global: true },
    ]);
  });
});

describe('PATCH /v1/skills/:name', () => {
  async function serve(store: BotStore): Promise<string> {
    const server = createGatewayServer({
      store,
      provider: {
        id: 'echo',
        async *complete() {
          yield 'ok';
        },
      },
      corsOrigin: 'http://localhost:4200',
      ids: () => crypto.randomUUID(),
      clock: () => new Date('2026-11-10T10:00:00.000Z'),
      rateLimitMax: 100,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    return `http://127.0.0.1:${address.port}`;
  }

  const patch = (base: string, name: string, body: unknown): Promise<Response> =>
    fetch(`${base}/v1/skills/${name}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('turns the switch on and off, and both lists show it', async () => {
    const store = await freshStore();
    store.saveSkill({ name: 'tone', body: 'Be brief.', createdAt });
    const base = await serve(store);

    const on = await patch(base, 'tone', { global: true });
    expect(on.status).toBe(200);
    expect(await on.json()).toEqual({ name: 'tone', global: true });
    const library = (await (await fetch(`${base}/v1/skills`)).json()) as { skills: unknown[] };
    expect(library.skills).toEqual([{ name: 'tone', body: 'Be brief.', global: true }]);
    const own = (await (await fetch(`${base}/v1/bots/${cumulus.id}/skills`)).json()) as {
      skills: unknown[];
    };
    expect(own.skills).toEqual([{ name: 'tone', body: 'Be brief.', global: true }]);

    const off = await patch(base, 'tone', { global: false });
    expect(await off.json()).toEqual({ name: 'tone', global: false });
    const after = (await (await fetch(`${base}/v1/bots/${cumulus.id}/skills`)).json()) as {
      skills: unknown[];
    };
    expect(after.skills).toEqual([]);
  });

  it('answers 404 for an unknown skill and 400 for a bad body or name', async () => {
    const store = await freshStore();
    store.saveSkill({ name: 'tone', body: 'Be brief.', createdAt });
    const base = await serve(store);

    expect((await patch(base, 'nope', { global: true })).status).toBe(404);
    expect((await patch(base, 'tone', { global: 'yes' })).status).toBe(400);
    expect((await patch(base, 'tone', { global: true, body: 'x' })).status).toBe(400);
    expect((await patch(base, 'Bad%20Name', { global: true })).status).toBe(400);
    expect(store.listSkills()).toEqual([{ name: 'tone', body: 'Be brief.' }]);
  });
});
