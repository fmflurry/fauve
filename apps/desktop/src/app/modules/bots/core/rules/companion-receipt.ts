import { translate } from '@/core/i18n';
import type { BotTurn, ChatMessage, RequestReceipt } from '@fauve/shared';

export function companionReceipts(
  messages: readonly ChatMessage[],
  turns: readonly BotTurn[],
  sending: readonly RequestReceipt[] = [],
  queued?: ReadonlyMap<string, unknown>,
): ReadonlyMap<string, string> {
  const active = new Map<string, string | undefined>();
  for (const { messageId, intent } of [
    ...sending,
    ...turns.flatMap((turn) => turn.receipts ?? []),
  ]) {
    active.set(messageId, active.get(messageId) ?? intent);
  }
  const result = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== 'user' || message.spoken || message.origin === 'routine') continue;
    if (active.has(message.id)) {
      result.set(message.id, receiptText(message, active.get(message.id)));
    } else if (queued?.has(message.id)) {
      result.set(
        message.id,
        translate('I’ve got your message. I’ll get back to you when it’s your turn.'),
      );
    }
  }
  return result;
}

function receiptText(message: ChatMessage, intent?: string): string {
  if (intent) return intent;
  const action =
    message.screenshotId || message.attachments?.length
      ? translate('I’ll take a look at what you sent.')
      : message.replyToId
        ? translate('I’ll take your reply into account.')
        : translate('I’ve got your message.');
  return action + ' ' + translate('I’ll get back to you here.');
}
