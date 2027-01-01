import { translate } from '@/core/i18n';
import type { ChannelMessage, ChannelSummary, ProviderUsage } from '@fauve/shared';
import { companionStep, pendingStep, type CompanionWorkStep } from './companion-activity';

export function channelSignIns(
  thread: readonly ChannelMessage[],
  providers: readonly ProviderUsage[],
) {
  const cards = new Map<string, { agent: string; label: string; text: string }>();
  const shown = new Set<string>();
  for (const row of [...thread].reverse()) {
    if (
      row.authorKind !== 'golem' ||
      row.status !== 'failed' ||
      (row.role !== 'bearer' && row.role !== 'delegate')
    )
      continue;
    for (const provider of providers) {
      if (!provider.canSignIn || shown.has(provider.id)) continue;
      const hint = translate(
        '{0} is not signed in on the host. Sign it in from Providers.',
        provider.label,
      );
      // Older rows lack the agent ID. Require independent confirmation from the host.
      const matches = row.signedOutAgent
        ? row.signedOutAgent === provider.id
        : provider.state === 'signed-out' && row.text === hint;
      if (!matches) continue;
      shown.add(provider.id);
      cards.set(row.id, {
        agent: provider.id,
        label: provider.label,
        text: row.text.endsWith(hint) ? row.text.slice(0, -hint.length).trimEnd() : row.text,
      });
      break;
    }
  }
  return cards;
}

export function channelStateLabel(channel: Pick<ChannelSummary, 'state' | 'running'>): string {
  if (channel.state === 'archived') {
    return translate('Archived');
  }
  if (channel.running) {
    return translate('Running');
  }
  return channel.state === 'stopped' ? translate('Stopped') : translate('Active');
}

export function channelRoleLabel(
  message: ChannelMessage,
  thread: readonly ChannelMessage[],
): string {
  switch (message.role) {
    case 'bearer':
      return translate('Bearer');
    case 'delegation': {
      const asked = thread.find((entry) => entry.seq > message.seq && entry.role === 'delegate');
      return asked === undefined
        ? translate('Delegation')
        : translate('Delegated to {0}', asked.authorName);
    }
    case 'delegate':
      return translate('Delegate');
    case 'notice':
      return translate('Notice');
    default:
      return translate('Owner');
  }
}

export function participantIds(
  channel: Pick<ChannelSummary, 'bearerId' | 'participants'>,
): string[] {
  const rest = channel.participants.filter((id) => id !== channel.bearerId);
  return channel.bearerId === null ? rest : [channel.bearerId, ...rest];
}

export function channelActivity(
  thread: readonly ChannelMessage[],
  workers: ChannelSummary['working'],
  participants: readonly string[],
) {
  const working = new Set(workers.map(({ botId }) => botId));
  const rows = thread
    .filter((message) => message.authorKind === 'golem' && message.status === 'running')
    .map((message) => {
      const { botId } = message;
      if (botId !== null) working.add(botId);
      const step = message.progress
        ? companionStep(message.progress.text)
        : pendingStep(translate('Working on it'));
      return {
        id: message.progress?.turnId ?? message.id,
        action: step,
        step: { ...step, text: message.authorName + ' · ' + step.text },
        message,
        startedAt: Date.parse(message.progress?.startedAt ?? message.createdAt),
        inParticipants: botId !== null && participants.includes(botId),
      };
    });
  return { rows, working };
}

export type ChannelWork = CompanionWorkStep & { readonly channelId: string };

/** Keep one clock for the turn as the bearer hands work to a delegate and takes it back. */
export function channelWork(
  rows: ReturnType<typeof channelActivity>['rows'],
  soleParticipant?: string,
): ChannelWork | null {
  const turn = rows.find(({ message }) => message.role === 'bearer') ?? rows[0];
  if (!turn) return null;
  const active = [...rows].reverse().find(({ message }) => message.progress) ?? rows.at(-1) ?? turn;
  return {
    id: turn.id,
    channelId: turn.message.channelId,
    startedAt: turn.startedAt,
    step: active.message.botId === soleParticipant ? active.action : active.step,
  };
}
