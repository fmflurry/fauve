import { translate } from '@/core/i18n';
import type { Channel, ChannelWorkerRole } from '@fauve/shared';

export type ChannelWorkerView = {
  readonly id: string;
  readonly name: string;
  readonly role: ChannelWorkerRole;
};

export type StopTarget =
  { readonly kind: 'turn' } | { readonly kind: 'golem'; readonly worker: ChannelWorkerView };

export type StopStep =
  | { readonly kind: 'confirm'; readonly target: StopTarget }
  | { readonly kind: 'choose'; readonly workers: readonly ChannelWorkerView[] };

export type StopConfirmation = {
  readonly heading: string;
  readonly body: string;
  readonly confirmLabel: string;
};

export function channelWorkers(
  channel: Pick<Channel, 'working' | 'messages'>,
  nameOf: (golemId: string) => string | null,
): ChannelWorkerView[] {
  return channel.working.map((worker) => {
    const row = [...channel.messages]
      .reverse()
      .find((message) => message.botId === worker.botId && message.status === 'running');
    return {
      id: worker.botId,
      name: nameOf(worker.botId) ?? row?.authorName ?? translate('Agent'),
      role: worker.role,
    };
  });
}

export function stopStep(workers: readonly ChannelWorkerView[]): StopStep {
  if (workers.length > 1) {
    return { kind: 'choose', workers };
  }
  const only = workers[0];
  return {
    kind: 'confirm',
    target: only === undefined ? { kind: 'turn' } : { kind: 'golem', worker: only },
  };
}

export function stopConfirmation(target: StopTarget, bearerName: string): StopConfirmation {
  const kept = translate(
    'The words written so far stay, and the channel waits until you resume it.',
  );
  if (target.kind === 'turn') {
    return {
      heading: translate('Stop every agent?'),
      body: translate('The whole turn stops: the bearer and each agent it delegated to. {0}', kept),
      confirmLabel: translate('Stop all'),
    };
  }
  const { name, role } = target.worker;
  if (role === 'bearer') {
    return {
      heading: translate('Stop {0}?', name),
      body: translate(
        '{0} bears this channel, so its whole turn stops, with any agent it delegated to. {1}',
        name,
        kept,
      ),
      confirmLabel: translate('Stop'),
    };
  }
  return {
    heading: translate('Stop {0}?', name),
    body: translate(
      "Only {0}'s part stops; its words so far stay. {1} is told you stopped it and goes on without it.",
      name,
      bearerName,
    ),
    confirmLabel: translate('Stop'),
  };
}

export function stopRequestGolem(target: StopTarget): string | undefined {
  return target.kind === 'golem' ? target.worker.id : undefined;
}

export function stopTargetLive(
  target: StopTarget,
  channel: Pick<Channel, 'running' | 'working'>,
): boolean {
  if (!channel.running) {
    return false;
  }
  return target.kind === 'turn' || channel.working.some((w) => w.botId === target.worker.id);
}
