import { expect, it } from 'vitest';
import type { BotTurn, ChatMessage } from '@fauve/shared';
import { companionReceipts } from './companion-receipt';

const user: ChatMessage = {
  id: 'one',
  botId: 'bot',
  role: 'user',
  content: 'Check the trains',
  createdAt: new Date().toISOString(),
  screenshotId: null,
  sourceDeviceId: null,
};
const turn: BotTurn = {
  id: 'turn',
  label: 'Trains',
  kind: 'chat',
  startedAt: user.createdAt,
  receipts: [{ messageId: user.id, intent: 'Je cherche les trains et je te redis ça.' }],
};

it('keeps each accepted request visible and replaces the initial text in place', () => {
  const rows = [user, { ...user, id: 'two', replyToId: 'old', content: 'Oui' }];
  const pending = [{ messageId: 'one' }, { messageId: 'two' }];
  expect([...companionReceipts(rows, [turn], pending)]).toEqual([
    ['one', 'Je cherche les trains et je te redis ça.'],
    ['two', 'I’ll take your reply into account. I’ll get back to you here.'],
  ]);
  expect([...companionReceipts(rows, [turn]).keys()]).toEqual(['one']);
  expect(companionReceipts(rows, []).size).toBe(0);
});

it('does not claim to be working before acceptance or while queued', () => {
  const photo = { ...user, screenshotId: 'image' };
  expect(companionReceipts([photo], [{ ...turn, receipts: undefined }]).size).toBe(0);
  expect(companionReceipts([photo], [], [], new Map([['one', {}]])).get('one')).toMatch(
    /your turn/,
  );
  expect(companionReceipts([photo], [], [{ messageId: 'one' }]).get('one')).toContain(
    'what you sent',
  );
  expect(companionReceipts([{ ...user, spoken: true }], [turn]).size).toBe(0);
});
