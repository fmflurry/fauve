import { translate } from '@/core/i18n';
import type { Channel, ChannelMessage, OwnerFile } from '@fauve/shared';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';

export type ChannelOutboxEntry = {
  readonly id: string;
  readonly channelId: string;
  readonly text: string;
  readonly replyToId?: string;
  readonly attachments?: readonly OwnerFile[];
  readonly createdAt: string;
  readonly state: 'sending' | 'failed';
};

export type ChannelThreadEntry = ChannelMessage & {
  readonly outbox?: ChannelOutboxEntry['state'];
  readonly fileName?: string;
};

function asMessage(entry: ChannelOutboxEntry): ChannelThreadEntry {
  return {
    id: entry.id,
    channelId: entry.channelId,
    seq: Number.MAX_SAFE_INTEGER,
    authorKind: 'owner',
    botId: null,
    authorName: translate('Owner'),
    role: 'owner',
    text: entry.text,
    ...(entry.replyToId === undefined ? {} : { replyToId: entry.replyToId }),
    status: 'done',
    createdAt: entry.createdAt,
    updatedAt: entry.createdAt,
    outbox: entry.state,
    ...(entry.attachments === undefined || entry.attachments.length === 0
      ? {}
      : { fileName: entry.attachments.map((file) => file.name).join(', ') }),
  };
}

export function threadWithOutbox(
  channel: Channel,
  outbox: readonly ChannelOutboxEntry[],
): readonly ChannelThreadEntry[] {
  const mine = outbox.filter((entry) => entry.channelId === channel.id);
  if (mine.length === 0) {
    return channel.messages;
  }
  const known = new Set(channel.messages.map((message) => message.id));
  const waiting = mine.filter((entry) => !known.has(entry.id));
  return waiting.length === 0 ? channel.messages : [...channel.messages, ...waiting.map(asMessage)];
}

export function settleOutbox(
  outbox: readonly ChannelOutboxEntry[],
  channel: Channel,
): readonly ChannelOutboxEntry[] {
  const known = new Set(channel.messages.map((message) => message.id));
  const kept = outbox.filter((entry) => entry.channelId !== channel.id || !known.has(entry.id));
  return kept.length === outbox.length ? outbox : kept;
}

export function deliveryLabel(
  message: ChannelThreadEntry,
  golemName: (botId: string) => string,
): string | null {
  if (message.outbox === 'sending') {
    return translate('Sending…');
  }
  if (message.outbox === 'failed') {
    return translate('Not sent');
  }
  if (message.delivery === 'queued') {
    return translate('Queued for the next turn');
  }
  if (message.delivery === 'steered') {
    return message.deliveredTo
      ? translate('Steered to {0}', golemName(message.deliveredTo))
      : translate('Steered');
  }
  return null;
}

const bareRefusal = 'The channel request is invalid';

export function postFailure(error: unknown): string {
  if (!(error instanceof Error) || error.message.length === 0) {
    return translate('The message was not sent. It stays in the thread: Retry sends it again.');
  }
  if (
    error instanceof GatewayRequestError &&
    error.code === 'invalid_channel' &&
    error.message === bareRefusal
  ) {
    return (
      translate(
        'The message was not sent: the gateway refused its text, most likely an invisible ',
      ) +
      'character pasted from a document. It stays in the thread: Retry sends it again without them.'
    );
  }
  return translate(
    'The message was not sent: {0}. It stays in the thread: Retry sends it again.',
    error.message,
  );
}
