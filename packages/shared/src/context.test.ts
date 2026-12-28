import { describe, expect, it } from 'vitest';
import {
  contextBudget,
  contextBudgetMaxTokens,
  contextThresholdTokens,
  parseBotContext,
} from './context.js';
import { parseBotStreamEvent } from './events.js';
import { parseBot, parseCreateBotRequest, parseUpdateBotRequest } from './protocol.js';

describe('contextBudget', () => {
  it('keeps the 50k budget when the agent reports no window, or a larger one', () => {
    expect(contextBudget(null)).toBe(contextBudgetMaxTokens);
    expect(contextBudget(0)).toBe(contextBudgetMaxTokens);
    expect(contextBudget(200_000)).toBe(50_000);
  });

  it('uses a smaller window the agent reports', () => {
    expect(contextBudget(32_768)).toBe(32_768);
  });
});

describe('contextThresholdTokens', () => {
  it('takes the share of the budget, 80 when the golem has none', () => {
    expect(contextThresholdTokens(50_000, null)).toBe(40_000);
    expect(contextThresholdTokens(50_000, 60)).toBe(30_000);
    expect(contextThresholdTokens(32_768, 90)).toBe(29_491);
  });
});

describe('parseBotContext', () => {
  it('fills every field an older gateway leaves out', () => {
    expect(parseBotContext({})).toEqual({
      success: true,
      data: {
        usedTokens: null,
        budgetTokens: 50_000,
        windowTokens: null,
        threshold: 80,
        autoCompact: true,
        compacting: false,
        lastCompactedAt: null,
        lastError: null,
        canCompact: true,
      },
    });
  });

  it('refuses a negative size', () => {
    expect(parseBotContext({ usedTokens: -1 }).success).toBe(false);
  });
});

describe('bot.context', () => {
  it('carries the whole gauge of one golem', () => {
    const parsed = parseBotStreamEvent({
      type: 'bot.context',
      botId: 'bot-a',
      context: { usedTokens: 48_000, threshold: 80, compacting: true },
    });
    expect(parsed).toMatchObject({
      success: true,
      data: {
        type: 'bot.context',
        botId: 'bot-a',
        context: { usedTokens: 48_000, budgetTokens: 50_000, compacting: true },
      },
    });
  });
});

describe('the golem context settings', () => {
  const bot = {
    id: '6b6f2f73-2b8e-4c8b-9f3d-2f1b9f6c7a10',
    name: 'Chef des Golems',
    createdAt: '2026-11-27T10:00:00.000Z',
  };

  it('reads an older gateway golem as the default threshold with auto compaction on', () => {
    expect(parseBot(bot)).toMatchObject({
      success: true,
      data: { contextCompactAt: null, contextAutoCompact: true },
    });
    expect(parseBot({ ...bot, contextCompactAt: 120 })).toMatchObject({
      success: true,
      data: { contextCompactAt: null },
    });
  });

  it('takes a threshold from 50 to 95 and the switch in a patch or a new golem', () => {
    expect(parseUpdateBotRequest({ contextCompactAt: 60 })).toEqual({
      success: true,
      data: { contextCompactAt: 60 },
    });
    expect(parseUpdateBotRequest({ contextCompactAt: null, contextAutoCompact: false })).toEqual({
      success: true,
      data: { contextCompactAt: null, contextAutoCompact: false },
    });
    expect(parseUpdateBotRequest({ contextCompactAt: 49 }).success).toBe(false);
    expect(parseUpdateBotRequest({ contextCompactAt: 96 }).success).toBe(false);
    expect(parseUpdateBotRequest({ contextCompactAt: 80.5 }).success).toBe(false);
    expect(parseUpdateBotRequest({ contextAutoCompact: 'yes' }).success).toBe(false);
    expect(parseCreateBotRequest({ name: 'Chef', contextCompactAt: 90 })).toEqual({
      success: true,
      data: { name: 'Chef', contextCompactAt: 90 },
    });
  });
});
