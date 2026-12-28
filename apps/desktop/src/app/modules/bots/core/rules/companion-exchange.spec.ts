import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import { afterSeen, lastExchange, seenUpTo } from '@/modules/bots/core/rules/companion-exchange';

const since = '2026-12-23T09:00:00.000Z';
let minute = 0;
const said = (
  role: ChatMessage['role'],
  content: string,
  over: Partial<ChatMessage> = {},
): ChatMessage => ({
  id: `m${++minute}`,
  botId: 'moss',
  role,
  content,
  createdAt: `2026-12-23T09:${String(minute).padStart(2, '0')}:00.000Z`,
  sourceDeviceId: null,
  screenshotId: null,
  ...over,
});
const last = (...messages: ChatMessage[]) => lastExchange(messages, since, (text) => text.trim());

describe('lastExchange', () => {
  it('has nothing to say before anything was said in this visit', () => {
    expect(last()).toBeNull();
    expect(last(said('assistant', 'Old', { createdAt: '2026-12-22T09:00:00.000Z' }))).toBeNull();
  });

  it('keeps the question while the reply is on its way, then shows both', () => {
    const asked = said('user', 'Is it out?');
    expect(last(asked)).toEqual({ asked: 'Is it out?', reply: null, rich: false, replyId: null });
    const reply = said('assistant', 'Yes, this morning.');
    expect(last(asked, reply)).toEqual({
      asked: 'Is it out?',
      reply: 'Yes, this morning.',
      rich: false,
      replyId: reply.id,
    });
  });

  it('tells news nobody asked for without a question', () => {
    expect(last(said('assistant', 'The build is green.'))?.asked).toBeNull();
  });

  it('matches the full one-line name of a recipient and keeps the final answer visible', () => {
    const inbox = { id: 'mail', name: 'Inbox', appearance: null };
    const work = { id: 'work', name: 'Inbox:  Work', appearance: null };
    const sent = said('assistant', 'To Inbox: Work: Check these messages.');
    const latest = (...rows: ChatMessage[]) =>
      lastExchange(rows, since, (text) => text, [inbox, work]);
    expect(latest(sent)?.handoff).toBe(work);
    expect(latest(sent, said('assistant', 'All done.'))?.reply).toBe('All done.');
  });

  it('passes over what other golems and routines write into the chat', () => {
    const letter = 'From Scout (another bot, not the owner):\n<<bot-1a>>\nDone\n<</bot-1a>>';
    const asked = said('user', 'Go');
    expect(last(asked, said('user', letter))?.asked).toBe('Go');
    expect(last(asked, said('user', 'Daily check', { origin: 'routine' }))?.asked).toBe('Go');
  });

  it('asks for the page of the conversation when words are not enough', () => {
    const rich = (content: string, over: Partial<ChatMessage> = {}) =>
      last(said('assistant', content, over))?.rich;
    expect(rich('Short.')).toBe(false);
    expect(rich('word '.repeat(200))).toBe(true);
    expect(rich('Look:\n```ts\nconst a = 1;\n```')).toBe(true);
    expect(rich('| a | b |\n|---|---|\n| 1 | 2 |')).toBe(true);
    expect(rich('See ![chart](/v1/files/1)')).toBe(true);
    expect(rich('Shot.', { screenshotId: 's1' })).toBe(true);
  });
});

describe('afterSeen', () => {
  const asked = said('user', 'Is it out?');
  const draft = said('assistant', 'Yes, this', { id: 'draft' });
  const whole = said('assistant', 'Yes, this morning.');
  const next = said('user', 'Tell the team');

  it('holds when the reply that was seen half written gets its own id', () => {
    const seen = seenUpTo([asked, draft]);
    expect(afterSeen([asked, draft], seen)).toEqual([]);
    expect(afterSeen([asked, whole], seen)).toEqual([]);
    expect(afterSeen([asked, whole, next], seen)).toEqual([next]);
    expect(afterSeen([whole], seenUpTo([draft]))).toEqual([]);
  });

  it('keeps what comes instead of a reply that never got whole', () => {
    expect(afterSeen([asked, next], seenUpTo([asked, draft]))).toEqual([next]);
  });

  it('starts again on a chat that was cleared', () => {
    expect(afterSeen([next], seenUpTo([asked, whole]))).toEqual([next]);
    expect(afterSeen([next], null)).toEqual([next]);
    expect(seenUpTo([])).toBeNull();
  });
});
