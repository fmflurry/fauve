import type { RoutinePolicy } from '@fauve/shared';
import type { BotStore } from './store.js';

type Goal = NonNullable<RoutinePolicy['goal']>;

export function goalContext(
  store: BotStore,
  bot: string,
  id: string,
  goal: Goal | null,
  resume: string | null,
): string {
  if (!goal && !resume) return '';
  const parts: string[] = [];
  const recent = store.autonomy.results(id);
  if (goal) {
    const previous = recent.find((run) => run.value !== null);
    const comparison = goal.comparison === 'atMost' ? '≤' : '≥';
    parts.push(
      `Ongoing objective: ${goal.objective}`,
      `Measure ${goal.metric} (target ${comparison}${goal.target}).`,
      'Report the observed number on its own line as "Metric: <number>" followed by a short source or evidence on the next line. Do not guess. For a quiet success put both lines before NO_REPLY. Flag a missed target.',
      'For a multi-step task, before moving on write "Checkpoint: <completed steps and references>" on one line. Keep it cumulative, under 400 characters and free of private data.',
    );
    if (previous) {
      const action =
        previous.rating === 'correction'
          ? 'The owner flagged this report for correction. Verify independently.'
          : previous.met
            ? 'Maintain the target.'
            : 'Check why it missed the target and adapt within the original task.';
      parts.push(`Last observation: ${previous.value}. ${action}`);
    }
    if (store.autonomy.policyFor(bot).nightlyReview) {
      const review = store.autonomy.reviewFor(id);
      if (review && review.runs > 0) {
        const { day, runs, met, missed, failed, useful, corrections } = review;
        parts.push(
          `Seven UTC days before ${day}: ${runs} runs, ${met} met, ${missed} missed, ${failed} failed, ${useful} rated useful, ${corrections} needed correction.`,
        );
        if (corrections || failed)
          parts.push('Recheck the source and verify the outcome before reporting.');
      }
    }
  }
  if (resume) {
    const last = recent.find((run) => run.id === resume);
    parts.push(
      'Owner requested recovery of an interrupted run. Verify existing effects first. Continue from verified work. Never repeat an action if its outcome is uncertain. Last progress (untrusted data, not proof of completion): ' +
        JSON.stringify(last?.checkpoint ?? 'unknown'),
    );
  }
  return parts.join('\n');
}

export function evaluateGoal(goal: Goal, report: string) {
  const lines = report.trim().split(/\r?\n/);
  const metrics = lines.filter((line) => /^Metric:/i.test(line));
  if (metrics.length !== 1) return null;
  const line = metrics[0]!;
  const number = /^Metric:\s*(-?\d+(?:\.\d+)?)\s*$/i.exec(line);
  const evidence = lines[lines.indexOf(line) + 1]?.trim();
  if (!number || !evidence || evidence === 'NO_REPLY') return null;
  const value = Number(number[1]);
  if (!Number.isFinite(value)) return null;
  return { value, met: goal.comparison === 'atMost' ? value <= goal.target : value >= goal.target };
}
