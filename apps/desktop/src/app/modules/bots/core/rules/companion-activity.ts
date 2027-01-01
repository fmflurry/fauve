import { translate } from '@/core/i18n';
import { stripHiddenText, type BotTurn } from '@fauve/shared';
import { workAction, type WorkAction, type WorkSource } from './work-activity';
import { workingStatusText } from './working-status';

export type WorkProp = 'search' | 'read' | 'write' | 'hourglass' | 'laptop';

export type CompanionWorkStep = {
  readonly id: string;
  readonly startedAt: number;
  readonly step: CompanionStep;
};

export type CompanionStep = {
  readonly text: string;
  readonly action: WorkAction | 'request';
  readonly prop: WorkProp | null;
};

const labels = {
  request: 'Request',
  read: 'Reading',
  search: 'Search',
  write: 'Writing',
  tool: 'Tool',
  delegate: 'Delegation',
  work: 'Working',
  wait: 'Waiting',
} as const;

export function stepLabel(action: CompanionStep['action']): string {
  return translate(labels[action]);
}

// An intent can stand in for the tool name. Match its opening verb, never a keyword in the subject.
function gesture(text: string, source?: WorkSource) {
  const known = workAction(text);
  if (known !== 'work') return known;
  if (/^(?:en attente|j[’']attends|waiting for)\b/i.test(text)) return 'wait';
  if (
    /^(?:recherche|je (?:cherche|recherche|compare|parcours)|websearch|searching|looking up)\b/i.test(
      text,
    )
  )
    return 'search';
  if (
    /^(?:lecture|consultation|vérification|je (?:lis|consulte|vérifie|relis)|reading|reviewing|checking)\b/i.test(
      text,
    )
  )
    return 'read';
  if (/^(?:rédaction|je (?:rédige|note)|j[’']écris|writing|drafting)\b/i.test(text)) return 'write';
  return source === 'tool' ? 'tool' : 'work';
}

export function pendingStep(text: string): CompanionStep {
  return { text, action: 'work', prop: null };
}

export function companionStep(status: string | null, source?: WorkSource): CompanionStep {
  const text = status ? stripHiddenText(workingStatusText(status)).trim() : '';
  if (source === 'delta')
    return {
      text: translate('Writing the reply'),
      action: 'write',
      prop: 'write',
    };
  if (!text)
    return {
      text: translate('Reading your message'),
      action: 'request',
      prop: null,
    };
  if (source === 'reasoning' || /^(?:Réflexion|Working through it)(?:…|\.\.\.)?$/i.test(text))
    return pendingStep(text);
  const action = gesture(text, source);
  if (action === 'search' || action === 'read' || action === 'write')
    return { text, action, prop: action };
  const processing = action === 'tool' || action === 'work';
  return { text, action, prop: processing ? 'laptop' : null };
}

/** Resumed and remote requests have a server turn but no local send subscription. */
export function serverActivity(turns: readonly BotTurn[], observedAt: number): CompanionWorkStep {
  const turn = turns.length === 1 ? turns[0] : undefined;
  const start = turn && Date.parse(turn.startedAt);
  const title = turn?.status ? workingStatusText(turn.status, turn.label) : null;
  return {
    id: turn?.id ?? 'busy',
    startedAt:
      start !== undefined && Number.isFinite(start) ? Math.min(start, observedAt) : observedAt,
    step: title
      ? companionStep(title)
      : pendingStep(
          turns.length > 1
            ? translate('{0} tasks in progress', turns.length)
            : translate('Working on your request'),
        ),
  };
}
