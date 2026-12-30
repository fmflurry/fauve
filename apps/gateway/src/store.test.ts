import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { AllowRule, Approval, ApprovalAudit } from '@fauve/shared';
import { sha256Text } from './device-crypto.js';
import { hostDeviceId, openBotStore } from './store.js';

const card = {
  pinned: false,
  group: null,
  description: null,
  appearance: null,
  agent: null,
  model: null,
  effort: null,
  notificationLevel: 'full',
  notificationGuidance: null,
  providerFallback: null,
  providerFallbacks: null,
  orchestration: null,
  contextCompactAt: null,
  contextAutoCompact: true,
  capabilities: ['bots'],
  lastMessage: null,
  unread: false,
  lastMessageAt: null,
  position: expect.any(Number),
};

const nimbus = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: "Nimbus'); DROP TABLE bots;--",
  createdAt: '2026-11-03T21:00:00.000Z',
  ...card,
};

const pebble = {
  id: '11111111-2222-4333-8444-555555555555',
  name: 'Pebble',
  createdAt: '2026-11-03T21:05:00.000Z',
  ...card,
};

const hello = {
  id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  botId: nimbus.id,
  role: 'user' as const,
  content: 'hello fauve',
  createdAt: '2026-11-03T21:06:00.000Z',
  sourceDeviceId: null,
  screenshotId: null,
};

const echo = {
  id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
  botId: nimbus.id,
  role: 'assistant' as const,
  content: 'Echo: hello fauve',
  createdAt: '2026-11-03T21:06:01.000Z',
  sourceDeviceId: null,
  screenshotId: null,
};

describe('bot store', () => {
  it('appends memory and enables a saved skill for one bot', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(nimbus);
    store.createBot(pebble);
    expect(store.readMemory(nimbus.id)).toEqual({ text: '', updatedAt: null });
    store.writeMemory(nimbus.id, 'the port is 4937', nimbus.createdAt);
    expect(store.readMemory(nimbus.id)?.text).toBe('the port is 4937');
    expect(store.readMemory(pebble.id)?.text).toBe('');
    store.saveSkill({ name: 'greet', body: 'Say hello.', createdAt: nimbus.createdAt });
    expect(store.enableSkill(nimbus.id, 'greet')).toBe(true);
    expect(store.enableSkill(nimbus.id, 'missing')).toBe(false);
    expect(store.listEnabledSkills(nimbus.id)).toEqual([{ name: 'greet', body: 'Say hello.' }]);
    expect(store.listEnabledSkills(pebble.id)).toEqual([]);
    expect(store.listSkills().map((skill) => skill.name)).toEqual(['greet']);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('persists bots oldest-first, including a name with SQL punctuation', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(dbPath);
    expect(store.createBot(nimbus)).toEqual(nimbus);
    expect(store.createBot(pebble)).toEqual(pebble);
    const scout = {
      ...pebble,
      id: '22222222-3333-4444-8555-666666666666',
      name: 'Scout',
      createdAt: '2026-11-03T21:10:00.000Z',
      description: 'Read-only search',
    };
    expect(store.createBot(scout)).toEqual(scout);
    expect(store.listBots()).toEqual([nimbus, pebble, scout]);
    expect(store.getBot(nimbus.id)).toEqual(nimbus);
    expect(store.getBot('missing')).toBeNull();
    store.close();

    const reopened = openBotStore(dbPath);
    expect(reopened.listBots()).toHaveLength(3);
    expect(reopened.getBot(nimbus.id)).toEqual(nimbus);
    reopened.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('writes at once while another process holds a read open on the database', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(dbPath);
    store.createBot(nimbus);
    const reader = new DatabaseSync(dbPath);
    reader.exec('BEGIN');
    expect(reader.prepare('SELECT count(*) AS n FROM bots').get()).toEqual({ n: 1 });
    const started = Date.now();
    store.appendMessage(hello);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(reader.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 0 });
    reader.exec('COMMIT');
    reader.close();
    expect(store.listMessages(nimbus.id)?.map((message) => message.id)).toEqual([hello.id]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('orders messages from the same millisecond by when they were saved', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(nimbus);
    const question = { ...hello, id: 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee' };
    const reply = {
      ...echo,
      id: '00000000-cccc-4ddd-8eee-ffffffffffff',
      createdAt: hello.createdAt,
    };
    store.appendMessage(question);
    store.appendMessage(reply);
    expect(store.getBot(nimbus.id)?.lastMessage).toBe('Echo: hello fauve');
    expect(store.listMessages(nimbus.id)?.map((message) => message.id)).toEqual([
      question.id,
      reply.id,
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('pins a bot, groups it, and clears unread after the latest message', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(
      'CREATE TABLE bots (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL)',
    );
    legacy.close();
    const store = openBotStore(dbPath);
    store.createBot(nimbus);
    expect(store.updateBot(nimbus.id, { pinned: true, group: 'Family' })).toMatchObject({
      pinned: true,
      group: 'Family',
      unread: false,
    });
    store.appendMessage(hello);
    store.appendMessage({ ...echo, content: `${'x'.repeat(90)}\nmore` });
    const listed = store.getBot(nimbus.id);
    expect(listed?.unread).toBe(true);
    expect(listed?.lastMessage).toBe(`${'x'.repeat(79)}…`);
    expect(store.updateBot(nimbus.id, { readAt: '2026-11-03T21:06:00.000Z' })?.unread).toBe(false);
    store.appendMessage({
      ...echo,
      id: 'dddddddd-eeee-4fff-8000-111111111111',
      content: 'later',
      createdAt: '2026-11-03T21:08:00.000Z',
    });
    expect(store.getBot(nimbus.id)?.unread).toBe(true);
    expect(store.getBot(nimbus.id)?.lastMessage).toBe('later');
    expect(store.getBot(nimbus.id)?.lastMessageAt).toBe('2026-11-03T21:08:00.000Z');
    expect(store.updateBot(nimbus.id, { readAt: echo.createdAt })?.unread).toBe(false);
    expect(store.updateBot('missing', { pinned: false })).toBeNull();
    store.close();
    const reopened = openBotStore(dbPath);
    expect(reopened.getBot(nimbus.id)).toMatchObject({
      pinned: true,
      group: 'Family',
      unread: false,
    });
    reopened.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('reads a damaged stored look as no look and keeps listing bots', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(dbPath);
    store.createBot(nimbus);
    store.close();
    for (const stored of ['not json', '{"shape":"cube"}']) {
      const raw = new DatabaseSync(dbPath);
      raw.prepare('UPDATE bots SET appearance = ? WHERE id = ?').run(stored, nimbus.id);
      raw.close();
      const reopened = openBotStore(dbPath);
      expect(reopened.listBots()).toMatchObject([{ id: nimbus.id, appearance: null }]);
      reopened.close();
    }
    await rm(dir, { recursive: true, force: true });
  });

  it('merges stored settings and reads a damaged row as nothing stored', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(dbPath);
    expect(store.readSettings()).toEqual({});
    store.writeSettings({ name: 'Mac mini', scheduler: false });
    store.writeSettings({ defaultModel: 'opus', name: null });
    expect(store.readSettings()).toEqual({ name: null, scheduler: false, defaultModel: 'opus' });
    store.close();
    const raw = new DatabaseSync(dbPath);
    raw.prepare('UPDATE settings SET value = ? WHERE id = 1').run('{"approvalTimeoutMs":1}');
    raw.close();
    const reopened = openBotStore(dbPath);
    expect(reopened.readSettings()).toEqual({});
    reopened.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('drops only a stored picture it would refuse, and keeps the other settings', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(dbPath);
    const icon = 'data:image/webp;base64,SG9tZQ==';
    store.writeSettings({ autonomous: false, icon });
    expect(store.readSettings()).toEqual({ autonomous: false, icon });
    store.close();
    const raw = new DatabaseSync(dbPath);
    raw
      .prepare('UPDATE settings SET value = ? WHERE id = 1')
      .run('{"autonomous":false,"scheduler":false,"icon":"data:image/svg+xml;base64,PHN2Zz4="}');
    raw.close();
    const reopened = openBotStore(dbPath);
    expect(reopened.readSettings()).toEqual({ autonomous: false, scheduler: false });
    reopened.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('rejects a duplicate bot id without replacing the stored name', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(nimbus);
    expect(() => store.createBot({ ...nimbus, name: 'Other' })).toThrow(/already exists/i);
    expect(store.getBot(nimbus.id)).toEqual(nimbus);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps each bot message list in append order', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(nimbus);
    store.createBot(pebble);
    expect(store.appendMessage(hello)).toEqual(hello);
    expect(store.appendMessage(echo)).toEqual(echo);
    expect(
      store.appendMessage({
        ...hello,
        id: 'cccccccc-dddd-4eee-8fff-000000000000',
        botId: pebble.id,
        content: 'only pebble',
      }),
    ).toMatchObject({ content: 'only pebble' });
    expect(store.listMessages(nimbus.id)).toEqual([hello, echo]);
    expect(store.listMessages(pebble.id)?.map((message) => message.content)).toEqual([
      'only pebble',
    ]);
    expect(store.listMessages('missing')).toBeNull();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the files a message carries, and hands them back with the bot for deletion', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(nimbus);
    const attachment = {
      id: 'dddddddd-eeee-4fff-8000-111111111111',
      token: '00000000000000000000000000000001',
      name: 'report.html',
      kind: 'html' as const,
      size: 2048,
    };
    const withFiles = { ...hello, attachments: [attachment] };
    expect(store.appendMessage(withFiles)).toEqual(withFiles);
    expect(store.listMessages(nimbus.id)).toEqual([withFiles]);
    expect(store.deleteBot(nimbus.id)).toEqual({ screenshotIds: [], attachments: [attachment] });
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('refuses a file list a reader would drop, and keeps an empty one out of the row', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(nimbus);
    const attachment = {
      id: 'dddddddd-eeee-4fff-8000-111111111111',
      token: '00000000000000000000000000000001',
      name: 'report.html',
      kind: 'html' as const,
      size: 2048,
    };
    expect(() =>
      store.appendMessage({
        ...hello,
        attachments: Array.from({ length: 11 }, () => attachment),
      }),
    ).toThrow(/attachments that are not valid/);
    const empty = store.appendMessage({ ...hello, attachments: [] });
    expect(empty).toEqual(hello);
    expect(store.listMessages(nimbus.id)).toEqual([hello]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('persists approvals, one allow rule, and the audit log', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(dbPath);
    store.createBot(nimbus);
    const approval: Approval = {
      id: 'cccccccc-dddd-4eee-8fff-111111111111',
      botId: nimbus.id,
      action: 'write_file',
      riskLevel: 'high',
      argsSummary: 'write_file hi.txt (2 bytes); DROP TABLE approvals;--',
      status: 'pending',
      createdAt: '2026-11-03T21:00:00.000Z',
      expiresAt: '2026-11-03T21:01:00.000Z',
      decidedAt: null,
    };
    expect(store.insertApproval(approval)).toEqual(approval);
    expect(store.getApproval(approval.id)).toEqual(approval);
    expect(store.listApprovals({ botId: nimbus.id, status: 'pending' })).toEqual([approval]);
    const heard: { id: string; status: string }[] = [];
    const leaveBroken = store.onApprovalChange(() => {
      throw new Error('broken listener');
    });
    const leave = store.onApprovalChange((changed) =>
      heard.push({ id: changed.id, status: changed.status }),
    );
    const secondPending: Approval = {
      ...approval,
      id: '11111111-2222-4333-8444-555555555555',
    };
    const autoApproved: Approval = {
      ...approval,
      id: '22222222-3333-4444-8555-666666666666',
      status: 'approved',
      decidedAt: approval.createdAt,
    };
    store.insertApproval(secondPending);
    store.insertApproval(autoApproved);
    expect(
      store.saveApprovalIfPending({
        ...approval,
        status: 'approved',
        decidedAt: approval.expiresAt,
      }),
    ).toBe(true);
    expect(
      store.saveApprovalIfPending({ ...approval, status: 'denied', decidedAt: approval.expiresAt }),
    ).toBe(false);
    leave();
    leaveBroken();
    expect(
      store.saveApprovalIfPending({
        ...secondPending,
        status: 'expired',
        decidedAt: approval.expiresAt,
      }),
    ).toBe(true);
    expect(heard).toEqual([
      { id: secondPending.id, status: 'pending' },
      { id: approval.id, status: 'approved' },
    ]);
    expect(store.getApproval(approval.id)?.status).toBe('approved');

    const rule: AllowRule = {
      id: 'dddddddd-eeee-4fff-8000-222222222222',
      botId: nimbus.id,
      action: 'write_file',
      createdAt: approval.createdAt,
    };
    expect(store.insertAllowRule(rule)).toEqual(rule);
    expect(store.findAllowRule(nimbus.id, 'write_file')).toEqual(rule);
    expect(store.findAllowRule(nimbus.id, 'send_message')).toBeNull();
    expect(() =>
      store.insertAllowRule({ ...rule, id: 'eeeeeeee-ffff-4000-8000-333333333333' }),
    ).toThrow(/already exists/i);

    const audit: ApprovalAudit = {
      id: 'ffffffff-aaaa-4bbb-8ccc-444444444444',
      approvalId: approval.id,
      botId: nimbus.id,
      kind: 'approved',
      detail: approval.argsSummary,
      createdAt: approval.expiresAt,
    };
    expect(store.appendAudit(audit)).toEqual(audit);
    expect(store.listAudit(approval.id)).toEqual([audit]);
    store.close();

    const reopened = openBotStore(dbPath);
    expect(reopened.getApproval(approval.id)?.argsSummary).toBe(approval.argsSummary);
    expect(reopened.listAudit(approval.id)).toEqual([audit]);
    reopened.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('adds the last run time and the once flag to an older routines table', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'legacy.sqlite');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`CREATE TABLE routines (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      schedule TEXT,
      prompt TEXT NOT NULL,
      quiet INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      next_run_at TEXT
    )`);
    legacy.exec(
      `INSERT INTO routines VALUES ('r1', 'b1', 'Hourly', 'cron', '0 * * * *', 'p', 1, '2026-11-04T12:00:00.000Z', NULL)`,
    );
    legacy.close();
    const store = openBotStore(dbPath);
    expect(store.getRoutine('r1')).not.toHaveProperty('once');
    expect(store.routineLastRun('r1')).toBeNull();
    store.setRoutineLastRun('r1', '2026-11-04T13:00:00.000Z');
    expect(store.routineLastRun('r1')).toBe('2026-11-04T13:00:00.000Z');
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('adds a source device to an older transcript and hashes device secrets', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'legacy.sqlite');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`);
    legacy.close();
    const store = openBotStore(dbPath);
    const host = store.ensureHostDevice('2026-11-04T16:00:00.000Z');
    expect(host).toMatchObject({ id: hostDeviceId, name: 'Host', platform: 'host' });
    expect(store.revokeDevice(host.id, '2026-11-04T16:01:00.000Z')).toBeNull();
    store.createBot(nimbus);
    expect(store.appendMessage({ ...hello, sourceDeviceId: host.id }).sourceDeviceId).toBe(host.id);
    const token = 'ab'.repeat(32);
    const phoneId = '11111111-2222-4333-8444-555555555555';
    store.insertDevice(
      {
        id: phoneId,
        name: 'Phone',
        platform: 'ios',
        role: 'phone',
        createdAt: '2026-11-04T16:00:00.000Z',
        revokedAt: null,
        lastSeenAt: null,
      },
      sha256Text(token),
    );
    expect(store.findDeviceByToken(token)?.name).toBe('Phone');
    expect(store.findDeviceByToken(sha256Text(token))).toBeNull();
    store.insertPairing({
      id: '22222222-3333-4444-8555-666666666666',
      code: 'ABCD2345',
      name: 'Linux',
      platform: 'linux',
      expiresAt: '2026-11-04T16:10:00.000Z',
    });
    expect(store.takePairing(' abcd2345 ', '2026-11-04T16:05:00.000Z')).toEqual({
      name: 'Linux',
      platform: 'linux',
      memberId: null,
    });
    expect(store.takePairing('ABCD2345', '2026-11-04T16:05:00.000Z')).toBeNull();
    store.insertPairing({
      id: '33333333-4444-4555-8666-777777777777',
      code: 'ZZZZZZZZ',
      name: 'Old',
      platform: 'darwin',
      expiresAt: '2026-11-04T15:00:00.000Z',
    });
    expect(store.takePairing('ZZZZZZZZ', '2026-11-04T16:00:00.000Z')).toBeNull();
    const command = store.insertLocalCommand({
      id: '44444444-5555-4666-8777-888888888888',
      deviceId: phoneId,
      botId: nimbus.id,
      content: 'ping',
      status: 'pending',
      result: null,
      createdAt: '2026-11-04T16:02:00.000Z',
    });
    expect(store.listPendingCommands(phoneId)).toEqual([command]);
    expect(store.completeLocalCommand(command.id, phoneId, 'ok')?.result).toBe('ok');
    expect(store.completeLocalCommand(command.id, phoneId, 'ok')).toBeNull();
    expect(store.touchDevice(phoneId, '2026-11-04T16:03:00.000Z')?.lastSeenAt).toBe(
      '2026-11-04T16:03:00.000Z',
    );
    expect(store.revokeDevice(phoneId, '2026-11-04T16:04:00.000Z')?.revokedAt).toBe(
      '2026-11-04T16:04:00.000Z',
    );
    expect(store.findDeviceByToken(token)).toBeNull();
    expect(
      store.touchDevice('99999999-9999-4999-8999-999999999999', '2026-11-04T16:03:00.000Z'),
    ).toBeNull();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it.each([
    ['the rule deletion', 'BEFORE DELETE ON allow_rules'],
    ['the agent change', 'BEFORE UPDATE OF agent ON bots'],
  ])('rolls back the agent change and the rule deletion when %s fails', async (_name, on) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(dbPath);
    store.createBot(nimbus);
    store.updateBot(nimbus.id, { agent: 'claude' });
    store.insertAllowRule({
      id: 'rule-1',
      botId: nimbus.id,
      action: 'agent_tool_read',
      createdAt: nimbus.createdAt,
    });
    const raw = new DatabaseSync(dbPath);
    raw.exec(`CREATE TRIGGER fail_patch ${on} BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    raw.close();
    expect(() => store.updateBot(nimbus.id, { agent: 'custom', name: 'Renamed' })).toThrow('boom');
    expect(store.getBot(nimbus.id)).toMatchObject({ agent: 'claude', name: nimbus.name });
    expect(store.findAllowRule(nimbus.id, 'agent_tool_read')).not.toBeNull();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('waits for a second connection that holds the write lock instead of failing busy', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(dbPath);
    store.createBot(nimbus);
    const holder = spawn(
      process.execPath,
      [
        '-e',
        `const { DatabaseSync } = require('node:sqlite');
         const db = new DatabaseSync(process.argv[1]);
         db.exec('BEGIN IMMEDIATE');
         console.log('locked');
         Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
         db.exec('COMMIT');`,
        dbPath,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    await once(holder.stdout, 'data');
    const started = Date.now();
    expect(store.appendMessage(hello).id).toBe(hello.id);
    expect(Date.now() - started).toBeGreaterThan(100);
    await once(holder, 'close');
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('backfills seq from the rowid order and keeps that order after VACUUM', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'legacy.sqlite');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`CREATE TABLE bots (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE messages (id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, role TEXT NOT NULL,
        content TEXT NOT NULL, created_at TEXT NOT NULL)`);
    legacy
      .prepare('INSERT INTO bots (id, name, created_at) VALUES (?, ?, ?)')
      .run(nimbus.id, nimbus.name, nimbus.createdAt);
    const insert = legacy.prepare(
      'INSERT INTO messages (id, bot_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (const id of ['c', 'b', 'gone', 'a']) {
      insert.run(id, nimbus.id, 'user', id, hello.createdAt);
    }
    legacy.exec("DELETE FROM messages WHERE id = 'gone'");
    legacy.close();
    const store = openBotStore(dbPath);
    store.appendMessage({ ...hello, id: '0', content: '0' });
    const before = store.listMessages(nimbus.id)?.map((message) => message.id);
    expect(before).toEqual(['c', 'b', 'a', '0']);
    const seqs = before?.map((id) => store.messageSeq(id));
    const raw = new DatabaseSync(dbPath);
    raw.exec('VACUUM');
    raw.close();
    expect(store.listMessages(nimbus.id)?.map((message) => message.id)).toEqual(before);
    expect(before?.map((id) => store.messageSeq(id))).toEqual(seqs);
    expect(store.listMessagesAfter(nimbus.id, seqs?.[0] ?? 0, 2).map((m) => m.id)).toEqual([
      'a',
      '0',
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('never reuses the seq of deleted newest messages', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    let store = openBotStore(dbPath);
    store.createBot(nimbus);
    store.appendMessage(hello);
    store.appendMessage(echo);
    const seen = store.messageSeq(hello.id) ?? -1;
    store.deleteMessage(echo.id);
    store.deleteMessage(hello.id);
    store.close();
    store = openBotStore(dbPath);
    const next = { ...hello, id: 'next', content: 'after the gap' };
    store.appendMessage(next);
    expect(store.messageSeq(next.id)).toBeGreaterThan(seen + 1);
    expect(store.listMessagesAfter(nimbus.id, seen + 1, 5).map((m) => m.id)).toEqual(['next']);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the original error when a pairing fails after its transaction ended', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.insertPairing({
      id: '22222222-3333-4444-8555-666666666666',
      code: 'ABCD2345',
      name: 'Odd',
      platform: 'beos' as 'linux',
      expiresAt: '2026-11-04T16:10:00.000Z',
    });
    expect(() => store.takePairing('ABCD2345', '2026-11-04T16:05:00.000Z')).toThrow(
      'Unknown paired platform: beos',
    );
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('saves a session only for the agent generation the turn started with', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(nimbus);
    store.updateBot(nimbus.id, { agent: 'custom' });
    const started = store.agentGeneration(nimbus.id) ?? -1;
    store.updateBot(nimbus.id, { agent: 'claude' });
    store.updateBot(nimbus.id, { agent: 'custom' });
    store.updateBot(nimbus.id, { agent: 'custom', name: 'Same agent' });
    const current = store.agentGeneration(nimbus.id) ?? -1;
    expect(current).toBe(started + 2);
    const session = { id: 'sess-1', seenSeq: 3, replySeq: 4 };
    store.saveAgentSession(nimbus.id, 'custom', started, session);
    expect(store.getAgentSession(nimbus.id, 'custom')).toBeNull();
    store.saveAgentSession(nimbus.id, 'claude', current, session);
    expect(store.getAgentSession(nimbus.id, 'claude')).toBeNull();
    store.saveAgentSession(nimbus.id, 'custom', current, session);
    expect(store.getAgentSession(nimbus.id, 'custom')).toEqual({
      ...session,
      startedSeq: null,
      usedTokens: null,
      lastTurnAt: null,
      instructionsHash: null,
      contextHashes: null,
    });
    store.clearAgentSession(nimbus.id, started);
    expect(store.getAgentSession(nimbus.id, 'custom')).toEqual({
      ...session,
      startedSeq: null,
      usedTokens: null,
      lastTurnAt: null,
      instructionsHash: null,
      contextHashes: null,
    });
    store.clearAgentSession(nimbus.id, current);
    expect(store.getAgentSession(nimbus.id, 'custom')).toBeNull();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the session start seq while usage and last turn move', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(nimbus);
    const generation = store.agentGeneration(nimbus.id) ?? 0;
    store.saveAgentSession(nimbus.id, null, generation, {
      id: 'sess-1',
      seenSeq: 10,
      replySeq: 11,
      startedSeq: 10,
      usedTokens: 1_000,
      lastTurnAt: '2026-11-16T08:00:00.000Z',
    });
    store.saveAgentSession(nimbus.id, null, generation, {
      id: 'sess-1',
      seenSeq: 20,
      replySeq: 21,
      startedSeq: 20,
      usedTokens: 180_000,
      lastTurnAt: '2026-11-16T09:00:00.000Z',
      instructionsHash: 'abc',
      contextHashes: { memory: '0123456789abcdef' },
    });
    expect(store.getAgentSession(nimbus.id, null)).toEqual({
      id: 'sess-1',
      seenSeq: 20,
      replySeq: 21,
      startedSeq: 10,
      usedTokens: 180_000,
      lastTurnAt: '2026-11-16T09:00:00.000Z',
      instructionsHash: 'abc',
      contextHashes: { memory: '0123456789abcdef' },
    });
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('adds the instructions hash to an older database and follows the latest save', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const first = openBotStore(dbPath);
    first.createBot(nimbus);
    const generation = first.agentGeneration(nimbus.id) ?? 0;
    const session = { id: 'sess-1', seenSeq: 1, replySeq: 2 };
    first.saveAgentSession(nimbus.id, null, generation, { ...session, instructionsHash: 'abc' });
    first.close();
    const legacy = new DatabaseSync(dbPath);
    legacy.exec('ALTER TABLE agent_sessions DROP COLUMN instructions_hash');
    legacy.close();
    const store = openBotStore(dbPath);
    expect(store.getAgentSession(nimbus.id, null)).toMatchObject({
      id: 'sess-1',
      instructionsHash: null,
    });
    store.saveAgentSession(nimbus.id, null, generation, { ...session, instructionsHash: 'abc' });
    store.saveAgentSession(nimbus.id, null, generation, { ...session, instructionsHash: 'def' });
    expect(store.getAgentSession(nimbus.id, null)?.instructionsHash).toBe('def');
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the last Microsoft 365 sign-in answer and forgets it on sign-out', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(dbPath);
    expect(store.readConnectorSignIn('office365')).toBeNull();
    store.writeConnectorSignIn('office365', {
      state: 'signed-in',
      account: 'camille@contoso.com',
      message: null,
      checkedAt: '2026-11-16T10:00:00.000Z',
    });
    store.close();

    const reopened = openBotStore(dbPath);
    expect(reopened.readConnectorSignIn('office365')).toEqual({
      state: 'signed-in',
      account: 'camille@contoso.com',
      message: null,
      checkedAt: '2026-11-16T10:00:00.000Z',
    });
    reopened.writeConnectorSignIn('office365', {
      state: 'failed',
      account: null,
      message: 'The sign-in code expired before it was used.',
      checkedAt: '2026-11-16T10:05:00.000Z',
    });
    expect(reopened.readConnectorSignIn('office365')).toMatchObject({
      state: 'failed',
      account: null,
      message: 'The sign-in code expired before it was used.',
    });
    reopened.clearConnectorSignIn('office365');
    expect(reopened.readConnectorSignIn('office365')).toBeNull();
    reopened.close();

    const capped = openBotStore(dbPath);
    capped.writeConnectorSignIn('office365', {
      state: 'failed',
      account: 'a'.repeat(250),
      message: 'm'.repeat(400),
      checkedAt: '2026-11-16T10:10:00.000Z',
    });
    const stored = capped.readConnectorSignIn('office365');
    expect(stored?.message).toHaveLength(300);
    expect(stored?.account).toHaveLength(200);
    capped.close();

    const legacy = new DatabaseSync(dbPath);
    legacy
      .prepare(
        `INSERT INTO connector_sign_in (connector_id, state, account, message, checked_at)
         VALUES ('office365', 'needs-consent', NULL, NULL, '2026-11-16T10:00:00.000Z')
         ON CONFLICT(connector_id) DO UPDATE SET state = excluded.state`,
      )
      .run();
    legacy.close();
    const after = openBotStore(dbPath);
    expect(after.readConnectorSignIn('office365')).toBeNull();
    after.close();

    const hostile = openBotStore(dbPath);
    const id = "office365'; DROP TABLE connector_sign_in;--";
    hostile.writeConnectorSignIn(id, {
      state: 'signed-out',
      account: null,
      message: null,
      checkedAt: '2026-11-16T10:00:00.000Z',
    });
    expect(hostile.readConnectorSignIn(id)).toMatchObject({ state: 'signed-out' });
    expect(hostile.readConnectorSignIn('office365')).toBeNull();
    hostile.close();

    const foreign = new DatabaseSync(dbPath);
    foreign
      .prepare(
        `UPDATE connector_sign_in SET state = 'failed', account = ?, message = ?
         WHERE connector_id = 'office365'`,
      )
      .run('a'.repeat(400), 'm'.repeat(500));
    foreign.close();
    const clipped = openBotStore(dbPath);
    const row = clipped.readConnectorSignIn('office365');
    expect(row?.account).toHaveLength(200);
    expect(row?.message).toHaveLength(300);
    clipped.close();

    const blank = new DatabaseSync(dbPath);
    blank
      .prepare(`UPDATE connector_sign_in SET account = '' WHERE connector_id = 'office365'`)
      .run();
    blank.close();
    const reset = openBotStore(dbPath);
    expect(reset.readConnectorSignIn('office365')?.account).toBeNull();
    reset.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('adds connector_sign_in to a database older than it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-store-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(
      'CREATE TABLE bots (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL)',
    );
    legacy.close();
    const store = openBotStore(dbPath);
    expect(store.readConnectorSignIn('office365')).toBeNull();
    store.writeConnectorSignIn('office365', {
      state: 'signed-in',
      account: 'camille@contoso.com',
      message: null,
      checkedAt: '2026-11-16T10:00:00.000Z',
    });
    expect(store.readConnectorSignIn('office365')).toMatchObject({ state: 'signed-in' });
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
});
