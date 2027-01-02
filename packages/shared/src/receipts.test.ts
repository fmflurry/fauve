import { expect, it } from 'vitest';
import { nextReceipts, parseBotTurnList, type ChatMessage } from './index.js';

const user: ChatMessage = {
  id: 'm1',
  botId: 'bot',
  role: 'user',
  content: 'Check the trains',
  createdAt: new Date().toISOString(),
  screenshotId: null,
  sourceDeviceId: null,
};
const requestId = 'request';
const ack = { type: 'chat.ack', requestId, userMessage: user } as const;
const intent = {
  type: 'chat.status',
  kind: 'intent',
  status: 'I’ll check the trains',
  requestId,
} as const;

it('matches only the first intent to each distinct owner message in event order', () => {
  const first = nextReceipts([], ack);
  expect(nextReceipts(first, { ...intent, kind: 'tool' })).toBe(first);
  const read = nextReceipts(first, intent);
  expect(nextReceipts(read, ack)).toBe(read);
  expect(nextReceipts(read, { ...intent, status: 'Reading' })).toBe(read);
  const more = nextReceipts(read, {
    type: 'chat.message',
    requestId,
    message: { ...user, id: 'm2' },
  });
  expect(more).toEqual([{ messageId: 'm1', intent: intent.status }, { messageId: 'm2' }]);
  const turn = { id: 'one', kind: 'chat', label: 'Trains', startedAt: user.createdAt };
  expect(parseBotTurnList({ turns: [turn, { ...turn, receipts: more }] })).toEqual({
    success: true,
    data: [turn, { ...turn, receipts: more }],
  });
});

it('ignores voice, routine and assistant messages', () => {
  for (const patch of [{ spoken: true }, { origin: 'routine' }, { role: 'assistant' }] as const) {
    expect(nextReceipts([], { ...ack, userMessage: { ...user, ...patch } })).toEqual([]);
  }
});
