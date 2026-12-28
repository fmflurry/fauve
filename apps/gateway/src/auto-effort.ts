import { definitionQuestion, greeting } from './small-talk.js';
import type { BrowserSourceHint } from './browser-sources.js';

export const autoEffortId = 'fauve-auto';
export type AutoEffort = 'low' | 'high' | 'max';

const levels = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

export function availableEffort(goal: AutoEffort, offered: readonly string[]): string | undefined {
  const choices = levels.filter((level) => offered.includes(level));
  if (choices.length < 2 || choices.at(-1) === 'low') return undefined;
  if (goal === 'max') return choices.at(-1);
  if (goal === 'high')
    return choices.find((level) => level === 'high' || level === 'xhigh') ?? choices.at(-1);
  return choices.find((level) => level === 'low') ?? choices[0];
}

type EffortContext = {
  readonly attachments?: boolean;
  readonly source?: BrowserSourceHint['kind'];
  readonly gameMap?: boolean;
  readonly standalone?: boolean;
};

export function estimateEffort(
  message: string,
  { attachments, source, gameMap, standalone = true }: EffortContext = {},
): AutoEffort {
  const text = message
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  if (
    /\b(?:architecture|architectural|refonte|redesign|repense|migrat\w*|proof|demontre|prouve|threat model|raisonnement approfondi|deep analysis)\b/.test(
      text,
    ) ||
    text.length > 4000
  )
    return 'max';
  if (
    attachments ||
    text.length > 350 ||
    /\b(?:analys\w*|debug\w*|bug|diagnos\w*|erreur|error|compar\w*|audit\w*|implement\w*|corrig\w*|securite|security|supprim\w*|delet\w*|deplo\w*|contradic\w*|reessaie|retry|echec|failed|pourquoi|why)\b/.test(
      text,
    ) ||
    /\b(?:puis|ensuite|and then|et aussi|refactor\w*|modifie|programme|concois|ecris|write|develop\w*|optimis\w*|optimiz\w*)\b/.test(
      text,
    )
  )
    return 'high';
  if (
    (!gameMap && definitionQuestion(message)) ||
    (standalone && greeting(text)) ||
    /^(?:bonjour|salut|hello|hi|merci|thanks)[!.? ]*$/.test(text)
  )
    return 'low';
  if (
    /\b(?:quelle heure|what time|meteo|weather|traduis|translate|reformule|rewrite|resume|summarize)\b/.test(
      text,
    )
  )
    return 'low';
  if (
    gameMap ||
    /^(?:quel(?:le)?s? (?:est|sont)|qui est|(?:what|who|which) (?:is|are))\b/.test(text) ||
    /\b(?:ou (?:se trouve|est|trouver|se situe)|where|trouve|cherche|recherche|search|find|look up|montre|show me)\b/.test(
      text,
    )
  )
    return source === 'page' ? 'low' : 'high';
  return 'high';
}

export function continuedEffort(
  goal: AutoEffort,
  history: readonly { title: string; input?: string; status?: string }[],
  missingImage: boolean,
): AutoEffort {
  if (goal !== 'low') return goal;
  if (missingImage || history.filter((tool) => tool.status === 'failed').length >= 2) return 'high';
  const tries = new Map<string, number>();
  for (const tool of history) {
    if (!tool.input) continue;
    const key = JSON.stringify([tool.title, tool.input]);
    const n = (tries.get(key) ?? 0) + 1;
    if (n >= 3) return 'high';
    tries.set(key, n);
  }
  return goal;
}
