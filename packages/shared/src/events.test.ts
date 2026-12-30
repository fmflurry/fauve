import { describe, expect, it } from 'vitest';
import { parseBotStreamEvent } from './events.js';

describe('parseBotStreamEvent', () => {
  it('reads a changed golem and a golem that starts or stops working', () => {
    expect(parseBotStreamEvent({ type: 'bot.changed', botId: 'bot-a' })).toEqual({
      success: true,
      data: { type: 'bot.changed', botId: 'bot-a' },
    });
    expect(parseBotStreamEvent({ type: 'bot.working', botId: 'bot-a', working: true })).toEqual({
      success: true,
      data: { type: 'bot.working', botId: 'bot-a', working: true },
    });
    expect(
      parseBotStreamEvent({ type: 'bot.working', botId: 'bot-a', working: false }).success,
    ).toBe(true);
  });

  it('reads the turns a golem runs, with what each one is about', () => {
    const turns = [
      {
        id: 'turn-1',
        kind: 'chat',
        label: 'Build the stop button',
        preview: 'Bonjour Sam',
        startedAt: '2026-11-24T20:00:00.000Z',
      },
      {
        id: 'turn-2',
        kind: 'routine',
        label: 'Morning brief',
        startedAt: '2026-11-24T20:00:02.000Z',
      },
    ];
    expect(parseBotStreamEvent({ type: 'bot.turns', botId: 'bot-a', turns })).toEqual({
      success: true,
      data: { type: 'bot.turns', botId: 'bot-a', turns },
    });
    expect(parseBotStreamEvent({ type: 'bot.turns', botId: 'bot-a', turns: [] }).success).toBe(
      true,
    );
  });

  it('reads approval.changed events for all statuses and rejects malformed ones', () => {
    const approvalId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    for (const status of ['pending', 'approved', 'denied', 'expired'] as const) {
      expect(
        parseBotStreamEvent({ type: 'approval.changed', botId: 'bot-a', approvalId, status }),
      ).toEqual({
        success: true,
        data: { type: 'approval.changed', botId: 'bot-a', approvalId, status },
      });
    }
    expect(
      parseBotStreamEvent({
        type: 'approval.changed',
        botId: 'bot-a',
        approvalId: 'not-a-uuid',
        status: 'approved',
      }).success,
    ).toBe(false);
    expect(
      parseBotStreamEvent({
        type: 'approval.changed',
        botId: 'bot-a',
        approvalId,
        status: 'unknown',
      }).success,
    ).toBe(false);
  });

  it('refuses an event this version does not know, or one missing its state', () => {
    expect(parseBotStreamEvent({ type: 'bot.status', botId: 'bot-a' }).success).toBe(false);
    expect(parseBotStreamEvent({ type: 'bot.working', botId: 'bot-a' }).success).toBe(false);
    expect(parseBotStreamEvent({ type: 'bot.working', botId: '', working: true }).success).toBe(
      false,
    );
    expect(parseBotStreamEvent({ type: 'bot.turns', botId: 'bot-a' }).success).toBe(false);
    expect(
      parseBotStreamEvent({
        type: 'bot.turns',
        botId: 'bot-a',
        turns: [{ id: 't', kind: 'stroll', label: 'x', startedAt: 'now' }],
      }).success,
    ).toBe(false);
  });
});
