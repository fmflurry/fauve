import { printable } from './printable.js';
import { skillIdleDays, type BotStore } from './store.js';

export { skillIdleDays };
const dayMs = 24 * 60 * 60 * 1000;
const sweepEveryMs = 6 * 60 * 60 * 1000;

export function sweepIdleSkills(store: BotStore, now: Date, log: (line: string) => void): string[] {
  const before = new Date(now.getTime() - skillIdleDays * dayMs).toISOString();
  return store.deleteIdleLearnedSkills(before).map(({ name, body, learnedBy }) => {
    log(
      `skill sweep: deleted ${name}, learned by ${learnedBy}, unused for ${skillIdleDays} days: ${JSON.stringify(printable(body))}`,
    );
    return name;
  });
}

export function startSkillSweep(
  store: BotStore,
  clock: () => Date,
  log: (line: string) => void,
): () => void {
  const sweep = (): void => {
    try {
      sweepIdleSkills(store, clock(), log);
    } catch (error) {
      log(`skill sweep failed: ${printable(String(error))}`);
    }
  };
  sweep();
  const timer = setInterval(sweep, sweepEveryMs);
  timer.unref();
  return () => clearInterval(timer);
}
