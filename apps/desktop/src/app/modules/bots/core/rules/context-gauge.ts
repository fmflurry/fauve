import { locale, translate } from '@/core/i18n';
import { contextCompactDefault, type Bot, type BotContext } from '@fauve/shared';

export type GaugeLevel = 'normal' | 'near' | 'over';

const nearPoints = 15;

export type GaugeView = {
  readonly fill: number;
  readonly percent: number | null;
  readonly level: GaugeLevel;
  readonly text: string;
  readonly label: string;
};

const tokens = (count: number): string => count.toLocaleString(locale());

export function hasGauge(context: BotContext | null): context is BotContext {
  return (
    context !== null &&
    (context.usedTokens !== null || context.lastCompactedAt !== null || context.compacting)
  );
}

export function gaugeView(context: BotContext): GaugeView {
  const used = context.usedTokens;
  const percent = used === null ? null : Math.round((used / context.budgetTokens) * 100);
  const level: GaugeLevel =
    percent === null
      ? 'normal'
      : percent >= context.threshold
        ? 'over'
        : percent >= context.threshold - nearPoints
          ? 'near'
          : 'normal';
  const compacts = context.autoCompact
    ? translate('compacts at {0}%', context.threshold)
    : translate('automatic compaction off');
  const label = context.compacting
    ? translate('Context: compacting now, {0}', compacts)
    : used === null || percent === null
      ? translate('Context: new session from a summary, {0}', compacts)
      : translate(
          'Context {0}% full: {1} of {2} tokens, {3}{4}',
          percent,
          tokens(used),
          tokens(context.budgetTokens),
          compacts,
          level === 'over' ? translate(', at the threshold') : '',
        );
  return {
    fill: percent === null ? 0 : Math.min(100, Math.max(0, percent)),
    percent,
    level,
    text: percent === null ? '–' : `${percent}`,
    label,
  };
}

export function gaugeLines(context: BotContext): readonly string[] {
  const used = context.usedTokens;
  return [
    used === null
      ? translate(
          'Size unknown until the next reply · budget {0} tokens',
          tokens(context.budgetTokens),
        )
      : `${tokens(used)} of ${tokens(context.budgetTokens)} tokens`,
    ...(context.windowTokens === null
      ? []
      : [translate('Model window {0} tokens', tokens(context.windowTokens))]),
    context.autoCompact
      ? translate('Compacts on its own at {0}%', context.threshold)
      : translate('Automatic compaction is off; it starts fresh at the budget'),
  ];
}

export type ContextChoice = 'off' | 60 | 75 | 80 | 85 | 90;

export const contextChoices: readonly {
  readonly choice: ContextChoice;
  readonly label: string;
  readonly summary: string;
}[] = [
  {
    choice: 'off',
    get label() {
      return translate('Off');
    },
    get summary() {
      return translate('Never compacts; a new session starts at the budget');
    },
  },
  {
    choice: 60,
    label: '60%',
    get summary() {
      return translate('Compacts early, the smallest context');
    },
  },
  {
    choice: 75,
    label: '75%',
    get summary() {
      return translate('Compacts a little early');
    },
  },
  {
    choice: 80,
    label: '80%',
    get summary() {
      return translate('The default');
    },
  },
  {
    choice: 85,
    label: '85%',
    get summary() {
      return translate('Keeps more before it compacts');
    },
  },
  {
    choice: 90,
    label: '90%',
    get summary() {
      return translate('Compacts late, close to the budget');
    },
  },
];

export function contextChoice(bot: Bot): ContextChoice | number {
  if (!bot.contextAutoCompact) {
    return 'off';
  }
  const at = bot.contextCompactAt ?? contextCompactDefault;
  return contextChoices.find((option) => option.choice === at)?.choice ?? at;
}

export function contextChoiceLabel(choice: ContextChoice | number): string {
  return choice === 'off' ? translate('Off') : `${choice}%`;
}

export function contextPatch(choice: ContextChoice): {
  readonly contextAutoCompact: boolean;
  readonly contextCompactAt?: number | null;
} {
  if (choice === 'off') {
    return { contextAutoCompact: false };
  }
  return {
    contextAutoCompact: true,
    contextCompactAt: choice === contextCompactDefault ? null : choice,
  };
}
