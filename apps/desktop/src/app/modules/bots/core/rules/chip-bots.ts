import type { BotAppearance } from '@fauve/shared';

export type ChipBot = {
  readonly id: string;
  readonly name: string;
  readonly appearance: BotAppearance | null;
};

export function chipBotsOf(bots: readonly ChipBot[]): readonly ChipBot[] {
  return bots.map(({ id, name, appearance }) => ({ id, name, appearance }));
}

export function sameChipBots(a: readonly ChipBot[], b: readonly ChipBot[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (bot, index) =>
        bot.id === b[index]?.id &&
        bot.name === b[index]?.name &&
        JSON.stringify(bot.appearance) === JSON.stringify(b[index]?.appearance),
    )
  );
}
