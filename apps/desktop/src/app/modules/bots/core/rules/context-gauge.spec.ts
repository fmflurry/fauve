import type { Bot, BotContext } from '@fauve/shared';
import {
  contextChoice,
  contextChoiceLabel,
  contextPatch,
  gaugeLines,
  gaugeView,
  hasGauge,
} from '@/modules/bots/core/rules/context-gauge';

const gauge = (patch: Partial<BotContext> = {}): BotContext => ({
  usedTokens: 48_000,
  budgetTokens: 50_000,
  windowTokens: null,
  threshold: 80,
  autoCompact: true,
  compacting: false,
  lastCompactedAt: null,
  lastError: null,
  canCompact: true,
  ...patch,
});

describe('gaugeView', () => {
  it('shows a Chef-like 48k session at 96%, over its 80% threshold, in words as well', () => {
    expect(gaugeView(gauge())).toEqual({
      fill: 96,
      percent: 96,
      level: 'over',
      text: '96',
      label: 'Context 96% full: 48,000 of 50,000 tokens, compacts at 80%, at the threshold',
    });
  });

  it('is near within 15 points of the threshold, and normal below', () => {
    expect(gaugeView(gauge({ usedTokens: 33_000 })).level).toBe('near');
    expect(gaugeView(gauge({ usedTokens: 20_000 })).level).toBe('normal');
    expect(gaugeView(gauge({ usedTokens: 23_000, threshold: 60 })).level).toBe('near');
  });

  it('caps the ring but says the real share past the budget', () => {
    const over = gaugeView(gauge({ usedTokens: 60_000 }));
    expect(over.fill).toBe(100);
    expect(over.text).toBe('120');
  });

  it('says a new session from a summary has no size yet, and when it compacts', () => {
    const fresh = gaugeView(gauge({ usedTokens: null, lastCompactedAt: '2026-11-27T10:00:00Z' }));
    expect(fresh).toMatchObject({ fill: 0, percent: null, level: 'normal', text: '–' });
    expect(fresh.label).toBe('Context: new session from a summary, compacts at 80%');
    expect(gaugeView(gauge({ compacting: true })).label).toBe(
      'Context: compacting now, compacts at 80%',
    );
    expect(gaugeView(gauge({ autoCompact: false })).label).toContain('automatic compaction off');
  });
});

describe('hasGauge', () => {
  it('shows only once there is a size, a compaction, or one running', () => {
    expect(hasGauge(null)).toBe(false);
    expect(hasGauge(gauge({ usedTokens: null }))).toBe(false);
    expect(hasGauge(gauge({ usedTokens: null, compacting: true }))).toBe(true);
    expect(hasGauge(gauge())).toBe(true);
  });
});

describe('gaugeLines', () => {
  it('names the model window only when the agent reported one', () => {
    expect(gaugeLines(gauge())).toEqual(['48,000 of 50,000 tokens', 'Compacts on its own at 80%']);
    expect(gaugeLines(gauge({ windowTokens: 200_000, autoCompact: false }))).toEqual([
      '48,000 of 50,000 tokens',
      'Model window 200,000 tokens',
      'Automatic compaction is off; it starts fresh at the budget',
    ]);
  });
});

describe('the Context choice', () => {
  const bot = (patch: Partial<Bot>): Bot =>
    ({ contextCompactAt: null, contextAutoCompact: true, ...patch }) as Bot;

  it('reads the stored threshold, the default, or off', () => {
    expect(contextChoice(bot({}))).toBe(80);
    expect(contextChoice(bot({ contextCompactAt: 60 }))).toBe(60);
    expect(contextChoice(bot({ contextCompactAt: 70 }))).toBe(70);
    expect(contextChoice(bot({ contextAutoCompact: false, contextCompactAt: 60 }))).toBe('off');
    expect(contextChoiceLabel(70)).toBe('70%');
    expect(contextChoiceLabel('off')).toBe('Off');
  });

  it('saves 80 as the default and off as the switch alone', () => {
    expect(contextPatch(80)).toEqual({ contextAutoCompact: true, contextCompactAt: null });
    expect(contextPatch(90)).toEqual({ contextAutoCompact: true, contextCompactAt: 90 });
    expect(contextPatch('off')).toEqual({ contextAutoCompact: false });
  });
});
