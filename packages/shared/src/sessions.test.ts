import { describe, expect, it } from 'vitest';
import { parseBotStreamEvent } from './events.js';
import {
  consumeSseBuffer,
  encodeServerEvent,
  parseBot,
  parseSendMessageRequest,
  parseServerEvent,
  parseServerSettings,
  parseUpdateBotRequest,
  parseUpdateServerSettingsRequest,
} from './protocol.js';
import {
  parseGolemSession,
  parseRouteMessageRequest,
  parseSessionCard,
  parseSessionList,
  parseUpdateSessionRequest,
  sessionLine,
  sessionStateLabel,
  statusWithoutLabel,
} from './sessions.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const sessionId = '11111111-2222-4333-8444-555555555555';
const messageId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const session = {
  id: sessionId,
  botId,
  title: 'Fix CI on #229',
  intent: 'make CI green',
  progress: 'npm ci fails on the lockfile',
  entities: ['#229', 'pnpm-lock.yaml'],
  openQuestion: null,
  state: 'running',
  done: false,
  createdAt: '2026-11-25T10:00:00.000Z',
  lastActivityAt: '2026-11-25T10:01:00.000Z',
  closedAt: null,
  digest: null,
  notes: 2,
};

describe('golem sessions', () => {
  it('parses a session and refuses one with an unknown state or a title too long', () => {
    expect(parseGolemSession(session)).toEqual({ success: true, data: session });
    expect(parseGolemSession({ ...session, state: 'sleeping' }).success).toBe(false);
    expect(parseGolemSession({ ...session, title: 'x'.repeat(61) }).success).toBe(false);
    expect(parseGolemSession({ ...session, openQuestion: '' }).success).toBe(false);
  });

  it('parses the list with the picks that wait, and an older gateway that sends none', () => {
    const choices = [
      {
        messageId,
        choices: [
          { to: sessionId, title: 'Fix CI on #229' },
          { to: 'new', title: 'New session' },
        ],
      },
    ];
    expect(parseSessionList({ sessions: [session], choices })).toEqual({
      success: true,
      data: { sessions: [session], choices },
    });
    expect(parseSessionList({ sessions: [] })).toEqual({
      success: true,
      data: { sessions: [], choices: [] },
    });
    expect(
      parseSessionList({ sessions: [session], choices: [{ messageId, choices: [] }] }).success,
    ).toBe(false);
    expect(parseSessionList({}).success).toBe(false);
  });

  it('takes a session id or "new" as a route target, and nothing else', () => {
    expect(parseRouteMessageRequest({ to: sessionId })).toEqual({
      success: true,
      data: { to: sessionId },
    });
    expect(parseRouteMessageRequest({ to: 'new' }).success).toBe(true);
    expect(parseRouteMessageRequest({ to: 'old' }).success).toBe(false);
    expect(parseRouteMessageRequest({ to: 'new', extra: 1 }).success).toBe(false);
  });

  it('takes a rename, a close, or a reopen, and refuses an empty update', () => {
    expect(parseUpdateSessionRequest({ title: '  Fix the lockfile  ' })).toEqual({
      success: true,
      data: { title: 'Fix the lockfile' },
    });
    expect(parseUpdateSessionRequest({ state: 'closed' }).success).toBe(true);
    expect(parseUpdateSessionRequest({ state: 'open' }).success).toBe(true);
    expect(parseUpdateSessionRequest({ state: 'running' }).success).toBe(false);
    expect(parseUpdateSessionRequest({}).success).toBe(false);
    expect(parseUpdateSessionRequest({ title: '   ' }).success).toBe(false);
  });

  it('reads a card with any of its fields, and refuses a wrong type', () => {
    expect(parseSessionCard({ progress: 'green', done: true })).toEqual({
      success: true,
      data: { progress: 'green', done: true },
    });
    expect(parseSessionCard({ question: null, entities: ['#1'], notes: [] }).success).toBe(true);
    expect(parseSessionCard({ notes: 'one' }).success).toBe(false);
    expect(parseSessionCard('green').success).toBe(false);
  });

  it('puts a text on one line and cuts it by code points', () => {
    expect(sessionLine('  a\n\tb  ', 10)).toBe('a b');
    expect(sessionLine('abcdef', 4)).toBe('abc…');
    expect(Array.from(sessionLine('😀'.repeat(10), 5)).length).toBe(5);
  });

  it('drops the session title or the owner message in front of a status', () => {
    const title = sessionLine(
      'https://github.com/examples/fauve This repo should be renamed fauve, everywhere',
      60,
    );
    expect(title).toBe('https://github.com/examples/fauve This repo should be renam…');
    expect(statusWithoutLabel(`${title} · Handing off a task`, title)).toBe('Handing off a task');
    expect(
      statusWithoutLabel(
        'https://github.com/examples/fauve This repo should be renamed fauve · Handing off a task',
        title,
      ),
    ).toBe('Handing off a task');
    expect(statusWithoutLabel('Fix CI on #229: Reading the logs', 'Fix CI on #229')).toBe(
      'Reading the logs',
    );
    expect(statusWithoutLabel('Fix CI on #229 — Reading the logs', 'Fix CI on #229')).toBe(
      'Reading the logs',
    );
  });

  it('keeps a status that does not start with the label, or is only the label', () => {
    expect(statusWithoutLabel('Handing off a task', 'Rename the repo')).toBe('Handing off a task');
    expect(statusWithoutLabel('Fix CI on #229 now', 'Fix CI on #229')).toBe('Fix CI on #229 now');
    expect(statusWithoutLabel('Rename the repo · ', 'Rename the repo')).toBe('Rename the repo ·');
    expect(statusWithoutLabel('Rename the repo', 'Rename the repo')).toBe('Rename the repo');
    expect(statusWithoutLabel('Reading a file', '')).toBe('Reading a file');
    expect(statusWithoutLabel('Rename the repo and more', 'Rename the repo…')).toBe(
      'Rename the repo and more',
    );
  });

  it('says what a session is doing', () => {
    expect(sessionStateLabel({ state: 'running', done: false })).toBe('working');
    expect(sessionStateLabel({ state: 'waiting', done: false })).toBe('waiting for you');
    expect(sessionStateLabel({ state: 'idle', done: true })).toBe('done');
    expect(sessionStateLabel({ state: 'idle', done: false })).toBe('idle');
    expect(sessionStateLabel({ state: 'closed', done: true })).toBe('closed');
  });
});

describe('the protocol of a golem that orchestrates', () => {
  it('carries where a message went, and the pick the owner is asked for', () => {
    const routed = {
      type: 'chat.routed' as const,
      requestId: 'r-1',
      sessionId,
      title: 'Fix CI on #229',
      mode: 'steered' as const,
      by: 'orchestrator' as const,
      ack: 'Adding that to Fix CI.',
    };
    expect(parseServerEvent(routed)).toEqual({ success: true, data: routed });
    expect(
      parseServerEvent({ ...routed, sessionId: null, title: '', mode: 'answered' }).success,
    ).toBe(true);
    expect(parseServerEvent({ ...routed, mode: 'lost' }).success).toBe(false);
    const choice = {
      type: 'chat.route_choice' as const,
      requestId: 'r-1',
      messageId,
      choices: [
        { to: sessionId, title: 'Fix CI on #229' },
        { to: 'new' as const, title: 'New session' },
      ],
    };
    expect(parseServerEvent(choice)).toEqual({ success: true, data: choice });
    expect(parseServerEvent({ ...choice, choices: [] }).success).toBe(false);
    expect(consumeSseBuffer(encodeServerEvent(routed) + encodeServerEvent(choice)).events).toEqual([
      routed,
      choice,
    ]);
  });

  it('carries a session on a chat row, and a picked session on a sent message', () => {
    const row = {
      id: messageId,
      botId,
      role: 'user',
      content: 'fix CI',
      createdAt: '2026-11-25T10:00:00.000Z',
      sourceDeviceId: null,
      screenshotId: null,
      sessionId,
    };
    const ack = { type: 'chat.ack', requestId: 'r-1', userMessage: row };
    expect(parseServerEvent(ack)).toEqual({ success: true, data: ack });
    expect(parseSendMessageRequest({ content: 'hi', sessionId }).success).toBe(true);
    expect(parseSendMessageRequest({ content: 'hi', sessionId: 'new' }).success).toBe(true);
    expect(parseSendMessageRequest({ content: 'hi', sessionId: 'old' }).success).toBe(false);
  });

  it('gives a golem and the server their orchestration switches, off for an older gateway', () => {
    const bot = { id: botId, name: 'Forge', createdAt: '2026-11-25T10:00:00.000Z' };
    expect(parseBot(bot)).toMatchObject({ success: true, data: { orchestration: null } });
    expect(parseBot({ ...bot, orchestration: true })).toMatchObject({
      success: true,
      data: { orchestration: true },
    });
    expect(parseUpdateBotRequest({ orchestration: null }).success).toBe(true);
    expect(parseUpdateBotRequest({ orchestration: 'yes' }).success).toBe(false);
    const settings = {
      name: null,
      defaultModel: null,
      approvalTimeoutMs: 60_000,
      scheduler: true,
    };
    expect(parseServerSettings(settings)).toMatchObject({
      success: true,
      data: { orchestration: false, orchestratorModel: null },
    });
    expect(
      parseUpdateServerSettingsRequest({ orchestration: true, orchestratorModel: 'haiku' }).success,
    ).toBe(true);
    for (const sessionsRunningMax of [1, 3, 12, null]) {
      expect(parseUpdateServerSettingsRequest({ sessionsRunningMax }).success).toBe(true);
    }
    for (const sessionsRunningMax of [0, -1, 1.5, '4', 13]) {
      expect(parseUpdateServerSettingsRequest({ sessionsRunningMax }).success).toBe(false);
    }
    expect(parseUpdateServerSettingsRequest({ orchestration: 'on' }).success).toBe(false);
  });

  it("names a turn's session and status on the live stream, and says when sessions change", () => {
    const turns = {
      type: 'bot.turns',
      botId,
      turns: [
        {
          id: 't-1',
          kind: 'chat',
          label: 'Fix CI on #229',
          startedAt: '2026-11-25T10:00:00.000Z',
          sessionId,
          status: 'Reading the logs',
        },
        {
          id: 't-2',
          kind: 'routine',
          label: 'Morning check',
          startedAt: '2026-11-25T10:00:00.000Z',
        },
      ],
    };
    expect(parseBotStreamEvent(turns)).toEqual({ success: true, data: turns });
    expect(parseBotStreamEvent({ type: 'bot.sessions', botId })).toEqual({
      success: true,
      data: { type: 'bot.sessions', botId },
    });
    expect(parseBotStreamEvent({ type: 'bot.sessions' }).success).toBe(false);
  });
});
