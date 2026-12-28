import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consumeSseBuffer, doctorGolemId, type ServerEvent } from '@fauve/shared';
import { ensureDoctorGolem } from './doctor-golem.js';
import type { ModelProvider } from './echo-provider.js';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer, type GatewayHttpOptions } from './server.js';
import { hostDeviceId, openBotStore, type BotStore } from './store.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const otherId = '7f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

let servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.map((server) => new Promise((resolve) => server.close(() => resolve(null)))),
  );
  servers = [];
});

type Roots = {
  workspace: string;
  profiles: string;
  acp: string;
  screenshots: string;
  outside: string;
};

async function setup(): Promise<{ store: BotStore; roots: Roots; dbPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-delete-'));
  const roots: Roots = {
    workspace: path.join(dir, 'workspace'),
    profiles: path.join(dir, 'profiles'),
    acp: path.join(dir, 'acp'),
    screenshots: path.join(dir, 'screenshots'),
    outside: path.join(dir, 'outside'),
  };
  for (const root of Object.values(roots)) {
    mkdirSync(root, { recursive: true });
  }
  const dbPath = path.join(dir, 'fauve.sqlite');
  const store = openBotStore(dbPath);
  store.createBot({ id: botId, name: 'Nimbus', createdAt: '2026-11-08T10:00:00.000Z' });
  store.createBot({ id: otherId, name: 'Cirrus', createdAt: '2026-11-08T10:00:01.000Z' });
  return { store, roots, dbPath };
}

async function start(
  store: BotStore,
  roots: Roots,
  provider: ModelProvider = new EchoModelProvider(),
  extra: Partial<GatewayHttpOptions> = {},
): Promise<string> {
  const options: GatewayHttpOptions = {
    store,
    provider,
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    workspaceRoot: roots.workspace,
    profilesRoot: roots.profiles,
    acpRoot: roots.acp,
    screenshotsRoot: roots.screenshots,
    ...extra,
  };
  const server = createGatewayServer(options);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  return `http://127.0.0.1:${address.port}`;
}

function remove(baseUrl: string, id: string): Promise<Response> {
  return fetch(`${baseUrl}/v1/bots/${id}`, { method: 'DELETE' });
}

function botRows(dbPath: string, id: string): Record<string, number> {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((row) => String(row['name']))
    .filter((table) =>
      db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .some(
          (column) => column['name'] === 'bot_id' || (table === 'bots' && column['name'] === 'id'),
        ),
    );
  const counts = Object.fromEntries(
    tables.map((table) => [
      table,
      Number(
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM ${table} WHERE ${table === 'bots' ? 'id' : 'bot_id'} = ?`,
          )
          .get(id)?.['n'],
      ),
    ]),
  );
  db.close();
  return counts;
}

describe('the store delete', () => {
  it('leaves no row of the bot in any table, and keeps the other bot and the library skill', async () => {
    const { store, dbPath } = await setup();
    const at = '2026-11-08T10:00:00.000Z';
    const approvalId = crypto.randomUUID();
    for (const id of [botId, otherId]) {
      store.writeMemory(id, 'a fact', at);
      store.insertAllowRule({
        id: crypto.randomUUID(),
        botId: id,
        action: 'write_file',
        createdAt: at,
      });
      const routineId = crypto.randomUUID();
      store.insertRoutine({
        id: routineId,
        botId: id,
        name: 'Daily',
        kind: 'cron',
        schedule: '0 9 * * *',
        prompt: 'plan the day',
        quiet: false,
        createdAt: at,
        nextRunAt: null,
      });
      const runId = crypto.randomUUID();
      store.startRoutineRun({ id: runId, routineId, botId: id, startedAt: at });
      store.finishRoutineRun(runId, 'quiet', 'NO_REPLY', at);
      store.autonomy.edit(id, {
        kind: 'golem',
        policy: { dailyTokens: 100, nightlyReview: true, deferredSkills: [] },
      });
      store.autonomy.edit(id, {
        kind: 'routine',
        routineId,
        policy: { dailyTokens: 30, goal: null },
      });
      store.autonomy.evaluate(runId, 0, true);
      store.autonomy.queue(routineId, null, false);
      store.insertLocalCommand({
        id: crypto.randomUUID(),
        deviceId: hostDeviceId,
        botId: id,
        content: 'in local ls',
        status: 'pending',
        result: null,
        createdAt: at,
      });
      store.saveAgentSession(id, null, 0, { id: 'session-1', seenSeq: null, replySeq: null });
      store.saveMcpServer(id, { name: 'fetch', command: 'uvx', args: [] });
      store.saveMcpOAuth(id, 'fetch', {
        serverUrl: 'https://example.com/mcp',
        clientId: 'c',
        tokenEndpoint: 'https://signin.example/token',
        resource: 'https://example.com/mcp',
        accessToken: 'at',
        refreshToken: null,
        expiresAt: null,
      });
      const question = store.appendRequestMessage(
        {
          id: crypto.randomUUID(),
          botId: id,
          role: 'user',
          content: 'hi',
          createdAt: at,
          sourceDeviceId: null,
          screenshotId: null,
        },
        'r1',
      );
      const answer = store.appendMessage({
        ...question,
        id: crypto.randomUUID(),
        role: 'assistant',
        content: 'https://docs.python.org/3/library/io.html',
      });
      store.browserSources.remember(question, answer, answer.content);
    }
    store.saveMcpServer('shared', { name: 'mail', command: 'uvx', args: [] });
    store.setSharedMcpEnabled(botId, 'mail', false);
    store.saveSkill({ name: 'notes', body: 'take notes', createdAt: at });
    store.enableSkill(botId, 'notes');
    expect(store.recordSkillUses(botId, ['notes'], at)).toEqual(['notes']);
    store.insertApproval({
      id: approvalId,
      botId,
      action: 'write_file',
      riskLevel: 'low',
      argsSummary: 'notes.txt',
      status: 'pending',
      createdAt: at,
      expiresAt: at,
      decidedAt: null,
    });
    store.appendAudit({
      id: crypto.randomUUID(),
      approvalId,
      botId,
      kind: 'created',
      detail: 'x',
      createdAt: at,
    });
    store.createChannel(
      {
        id: 'ch',
        title: 'Launch',
        bearerId: botId,
        participants: [otherId],
        boardId: null,
        cardId: null,
      },
      at,
    );
    store.openChannelTurn('ch', null, crypto.randomUUID(), at);
    store.createChannel(
      {
        id: 'ch2',
        title: 'Ops',
        bearerId: otherId,
        participants: [botId],
        boardId: null,
        cardId: null,
      },
      at,
    );
    store.editChannel('ch2', { participants: [] }, crypto.randomUUID(), at);
    store.createBoard(
      { id: 'b', name: 'Shop', description: '', context: '', autoRun: false, golemIds: [botId] },
      at,
    );
    const memberId = crypto.randomUUID();
    store.createMember({ id: memberId, name: 'Ana', createdAt: at });
    store.updateMember(memberId, { golemIds: [botId] });
    const sessionId = crypto.randomUUID();
    store.openSession(
      { id: sessionId, botId, kind: 'worker', title: 'Fix CI', intent: 'make CI green' },
      at,
    );
    store.updateSessionCard(
      sessionId,
      { progress: 'done', question: null, entities: ['#229'], notes: ['pnpm 10'], done: true },
      at,
    );
    expect(store.closeSession(sessionId, at)).toBe(true);
    store.recordRoute(
      {
        id: crypto.randomUUID(),
        botId,
        messageId: crypto.randomUUID(),
        sessionId,
        mode: 'new',
        by: 'rule',
        evidence: 'empty',
      },
      at,
    );
    store.writeContext(botId, { ...store.readContext(botId), summary: 'notes', summarySeq: 1 });
    store.saveSecret('API_KEY', { value: 'k', botIds: [botId, otherId] }, at);
    store.appendComputerControlAudit({
      id: crypto.randomUUID(),
      botId,
      kind: 'stopped',
      computerId: null,
      computerName: null,
      detail: 'Stopped by device d.',
      createdAt: at,
    });
    store.recordTokenUsage({
      at,
      botId,
      golemName: 'Doomed',
      provider: 'claude',
      model: null,
      kind: 'chat',
      sessionKey: 'agent:a',
      title: 'Hello',
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: null,
      cacheWriteTokens: null,
    });
    const before = botRows(dbPath, botId);
    expect(Object.values(before).every((count) => count > 0)).toBe(true);
    expect(store.deleteBot(botId)).not.toBeNull();
    expect(Object.values(botRows(dbPath, botId)).every((count) => count === 0)).toBe(true);
    expect(botRows(dbPath, otherId)['memories']).toBe(1);
    expect(store.listSkills().map((skill) => skill.name)).toEqual(['notes']);
    expect(store.deleteBot(botId)).toBeNull();
  });
});

describe('Medic deletes channels in private chat', () => {
  it('requires one decision per channel even in autonomous mode and skips changed channels', async () => {
    const { store, roots } = await setup();
    ensureDoctorGolem(store, () => new Date());
    const now = new Date().toISOString();
    const archived = crypto.randomUUID();
    const denied = crypto.randomUUID();
    const changed = crypto.randomUUID();
    for (const [id, title] of [
      [archived, 'Old'],
      [denied, 'Keep'],
      [changed, 'New'],
    ] as const) {
      store.createChannel(
        { id, title, participants: [], bearerId: botId, boardId: null, cardId: null },
        now,
      );
    }
    store.archiveChannel(archived, now);
    let context = '';
    const base = await start(
      store,
      roots,
      {
        id: 'openai-compatible',
        async *complete(turn) {
          context = turn.context ?? '';
          yield 'Confirm.\nDELETE CH';
          yield `ANNEL: ${archived}\nDELETE CHANNEL: ${archived}\nDELETE CHANNEL: ${denied}\nDELETE CHANNEL: ${changed}`;
        },
      },
      { autonomousOn: true, approvalTimeoutMs: 3000 },
    );
    const response = await fetch(`${base}/v1/bots/${doctorGolemId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Delete Old, Keep and New', requestId: 'delete-channels' }),
    });
    for (const id of [archived, denied, changed]) {
      const card = await vi.waitFor(() => {
        const [pending] = store.listApprovals({ botId: doctorGolemId, status: 'pending' });
        if (!pending) throw new Error('Missing approval for ' + id);
        return pending;
      });
      expect(card).toMatchObject({ action: 'channel_delete', riskLevel: 'high' });
      expect(card.argsSummary).toContain(id);
      expect(card.argsSummary).toContain('cannot be undone');
      expect(store.getChannel(id)).not.toBeNull();
      if (id === changed) store.archiveChannel(id, now);
      const answered = await fetch(`${base}/v1/approvals/${card.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision: id === denied ? 'deny' : 'always_allow' }),
      });
      expect(answered.status).toBe(200);
    }
    const { events } = consumeSseBuffer(await response.text());
    expect(context).toContain('DELETE CHANNEL:');
    expect(context).toContain(archived);
    expect(
      events
        .flatMap((e) => (e.type === 'chat.delta' ? [e.delta] : []))
        .join('')
        .trim(),
    ).toBe('Confirm.');
    expect(events.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: {
        content: expect.stringContaining(
          'Deleted channel Old.\nDenied channel deletion for Keep.\nCannot delete New.',
        ),
      },
    });
    expect(store.getChannel(archived)).toBeNull();
    expect(store.getChannel(denied)).not.toBeNull();
    expect(store.getChannel(changed)).not.toBeNull();
    expect(store.findAllowRule(doctorGolemId, 'channel_delete')).toBeNull();
  });
});

describe('Medic administration in private chat', () => {
  it('asks even in autonomous mode, checks stale targets and respects a denial', async () => {
    const { store, roots } = await setup();
    ensureDoctorGolem(store, () => new Date());
    const now = new Date().toISOString();
    const channel = crypto.randomUUID();
    const board = crypto.randomUUID();
    store.createChannel(
      {
        id: channel,
        title: 'Launch',
        participants: [],
        bearerId: botId,
        boardId: null,
        cardId: null,
      },
      now,
    );

    store.createBoard(
      { id: board, name: 'Project', description: '', context: '', autoRun: false },
      now,
    );
    const session = crypto.randomUUID();
    store.openSession({ id: session, botId, kind: 'worker', title: 'Old', intent: 'work' }, now);
    const archivedWorker = crypto.randomUUID();
    store.updateBot(botId, { orchestration: true });
    store.openSession(
      { id: archivedWorker, botId, kind: 'worker', title: 'Resume', intent: 'work' },
      now,
    );
    store.closeSession(archivedWorker, now);
    const actions = [
      { action: 'channel.archive', id: channel },
      { action: 'board.delete', id: board },
      { action: 'gateway.update', data: { scheduler: false } },
      { action: 'session.update', id: session, data: { title: 'New', state: 'closed' } },
      { action: 'session.update', id: archivedWorker, data: { state: 'open' } },
    ];
    let context = '';
    const base = await start(
      store,
      roots,
      {
        id: 'openai-compatible',
        async *complete(turn) {
          context = turn.context ?? '';
          yield 'Confirm.\nAD';
          yield actions
            .map((a) => 'ADMIN: ' + JSON.stringify(a))
            .join('\n')
            .slice(2);
        },
      },
      { autonomousOn: true, approvalTimeoutMs: 5000 },
    );
    const response = await fetch(`${base}/v1/bots/${doctorGolemId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Manage the project', requestId: 'administration' }),
    });
    for (const [index, target] of [
      channel,
      board,
      'scheduler',
      session,
      archivedWorker,
    ].entries()) {
      const card = await vi.waitFor(() => {
        const [pending] = store.listApprovals({ botId: doctorGolemId, status: 'pending' });
        if (!pending) throw new Error('Missing approval for ' + target);
        return pending;
      });
      expect(card).toMatchObject({ action: 'medic_admin', riskLevel: 'high' });
      expect(card.argsSummary).toContain(target);
      if (index === 1) store.updateBoard(board, { name: 'Renamed' }, now);
      const answered = await fetch(`${base}/v1/approvals/${card.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision: index === 2 ? 'deny' : 'always_allow' }),
      });
      expect(answered.status).toBe(200);
    }
    const { events } = consumeSseBuffer(await response.text());
    expect(context).toContain('channel.archive');
    expect(context).toContain(channel);
    expect(context).toContain(board);
    expect(
      events
        .flatMap((e) => (e.type === 'chat.delta' ? [e.delta] : []))
        .join('')
        .trim(),
    ).toBe('Confirm.');
    expect(events.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: expect.stringContaining('target changed') },
    });
    expect(store.getChannel(channel)?.state).toBe('archived');
    expect(store.getBoard(board)?.name).toBe('Renamed');
    expect(store.readSettings().scheduler).toBeUndefined();
    expect(store.getSession(session)).toMatchObject({ title: 'New', state: 'closed' });
    expect(store.getSession(archivedWorker)?.state).toBe('idle');
    expect(store.findAllowRule(doctorGolemId, 'medic_admin')).toBeNull();
  });
});

describe('Medic deletes golems in private chat', () => {
  it('requires a separate decision for each target even in autonomous mode and cleans up only the approved golem', async () => {
    const { store, roots } = await setup();
    ensureDoctorGolem(store, () => new Date());
    for (const id of [botId, otherId]) {
      mkdirSync(path.join(roots.workspace, id));
    }
    let context = '';
    const baseUrl = await start(
      store,
      roots,
      {
        id: 'openai-compatible',
        async *complete(turn) {
          context = turn.context ?? '';
          yield 'Please confirm.\nDEL';
          yield `ETE BOT: {"bot":"Nimbus"}\nDELETE BOT: {"bot":"${botId}"}\nDELETE BOT: {"bot":"${otherId}"}`;
        },
      },
      { autonomousOn: true, approvalTimeoutMs: 3000 },
    );
    const response = await fetch(`${baseUrl}/v1/bots/${doctorGolemId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Delete Nimbus and Cirrus', requestId: 'delete-two' }),
    });
    const decide = async (target: string, decision: string) => {
      const card = await vi.waitFor(() => {
        const [pending] = store.listApprovals({ botId: doctorGolemId, status: 'pending' });
        if (!pending) throw new Error('No pending deletion');
        return pending;
      });
      expect(card).toMatchObject({ action: 'bot_delete', riskLevel: 'high' });
      expect(card.argsSummary).toContain(target);
      expect(card.argsSummary).toContain('cannot be undone');
      expect(store.getBot(target)).not.toBeNull();
      const answered = await fetch(`${baseUrl}/v1/approvals/${card.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      expect(answered.status).toBe(200);
    };
    await decide(botId, 'always_allow');
    await decide(otherId, 'deny');
    const { events } = consumeSseBuffer(await response.text());
    expect(context).toContain('DELETE BOT:');
    const streamed = events
      .flatMap((event) => (event.type === 'chat.delta' ? [event.delta] : []))
      .join('');
    expect(streamed.trim()).toBe('Please confirm.');
    expect(events.filter((event) => event.type === 'approval.required')).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: {
        content: 'Please confirm.\n\nDeleted agent Nimbus.\nDenied bot_delete for Cirrus.',
      },
    });
    expect(store.findAllowRule(doctorGolemId, 'bot_delete')).toBeNull();
    expect(store.getBot(botId)).toBeNull();
    expect(existsSync(path.join(roots.workspace, botId))).toBe(false);
    expect(store.getBot(otherId)).not.toBeNull();
    expect(existsSync(path.join(roots.workspace, otherId))).toBe(true);
  });
});

describe('deleting a bot', () => {
  it('removes the bot and everything only it owns, and leaves the other bot alone', async () => {
    const { store, roots } = await setup();
    const baseUrl = await start(store, roots);
    const sent = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'hello', requestId: 'r1' }),
    });
    await sent.text();
    store.writeMemory(botId, 'likes tea', '2026-11-08T10:00:00.000Z');
    store.writeMemory(otherId, 'likes coffee', '2026-11-08T10:00:00.000Z');
    for (const root of [roots.workspace, roots.profiles, roots.acp]) {
      mkdirSync(path.join(root, botId, 'nested'), { recursive: true });
      writeFileSync(path.join(root, botId, 'nested', 'file.txt'), 'x');
      mkdirSync(path.join(root, otherId), { recursive: true });
    }
    expect((await remove(baseUrl, botId)).status).toBe(204);
    expect(store.getBot(botId)).toBeNull();
    expect(store.listMessages(botId)).toBeNull();
    expect(store.readMemory(otherId)?.text).toBe('likes coffee');
    for (const root of [roots.workspace, roots.profiles, roots.acp]) {
      expect(existsSync(path.join(root, botId))).toBe(false);
      expect(existsSync(path.join(root, otherId))).toBe(true);
    }
    expect(store.listBots().map((bot) => bot.name)).toEqual(['Cirrus']);
    expect((await remove(baseUrl, botId)).status).toBe(404);
  });

  it('removes only a link that stands in for the bot folder, never what it points to', async () => {
    const { store, roots } = await setup();
    const baseUrl = await start(store, roots);
    writeFileSync(path.join(roots.outside, 'keep.txt'), 'safe');
    symlinkSync(roots.outside, path.join(roots.workspace, botId));
    expect((await remove(baseUrl, botId)).status).toBe(204);
    expect(existsSync(path.join(roots.workspace, botId))).toBe(false);
    expect(existsSync(path.join(roots.outside, 'keep.txt'))).toBe(true);
  });

  it('refuses to delete Docteur Golem', async () => {
    const { store, roots } = await setup();
    store.createBot({
      id: doctorGolemId,
      name: 'Docteur Golem',
      createdAt: '2026-11-08T09:00:00.000Z',
    });
    const baseUrl = await start(store, roots);
    const refused = await remove(baseUrl, doctorGolemId);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('bot_built_in');
    expect(store.getBot(doctorGolemId)).not.toBeNull();
  });

  it('stops a running turn of the bot it deletes', async () => {
    const { store, roots } = await setup();
    let stopped = false;
    const slow: ModelProvider = {
      id: 'echo',
      async *complete(turn) {
        yield 'thinking ';
        await new Promise((resolve) => turn.signal?.addEventListener('abort', resolve));
        stopped = turn.signal?.aborted === true;
        throw new Error('stopped');
      },
    };
    const baseUrl = await start(store, roots, slow);
    const response = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'hello', requestId: 'r2' }),
    });
    const reader = response.body?.getReader();
    let buffer = '';
    const events: ServerEvent[] = [];
    while (!events.some((event) => event.type === 'chat.ack')) {
      const chunk = await reader?.read();
      if (chunk === undefined || chunk.done) {
        break;
      }
      buffer += new TextDecoder().decode(chunk.value);
      const consumed = consumeSseBuffer(buffer);
      buffer = consumed.rest;
      events.push(...consumed.events);
    }
    expect((await remove(baseUrl, botId)).status).toBe(204);
    await reader?.cancel();
    expect(stopped).toBe(true);
    expect(store.getBot(botId)).toBeNull();
  });

  it('stops a scheduled routine of the bot it deletes, and the gateway stays up', async () => {
    const { store, roots } = await setup();
    let started: () => void = () => undefined;
    const running = new Promise<void>((resolve) => (started = resolve));
    let stopped = false;
    const slow: ModelProvider = {
      id: 'echo',
      async *complete(turn) {
        started();
        yield 'thinking ';
        await new Promise((resolve) => turn.signal?.addEventListener('abort', resolve));
        stopped = turn.signal?.aborted === true;
        throw new Error('stopped');
      },
    };
    store.insertRoutine({
      id: crypto.randomUUID(),
      botId,
      name: 'Daily',
      kind: 'cron',
      schedule: '* * * * *',
      prompt: 'plan the day',
      quiet: false,
      createdAt: '2026-11-08T10:00:00.000Z',
      nextRunAt: '2026-11-08T10:00:00.000Z',
    });
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', record);
    try {
      const baseUrl = await start(store, roots, slow, { schedulerMs: 10, turnDrainMs: 2_000 });
      await running;
      expect((await remove(baseUrl, botId)).status).toBe(204);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(stopped).toBe(true);
      expect(store.getBot(botId)).toBeNull();
      expect((await fetch(`${baseUrl}/health`)).status).toBe(200);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', record);
    }
  });
});
