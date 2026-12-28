import type { Channel, ChannelMessage } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import {
  deliveryLabel,
  postFailure,
  settleOutbox,
  threadWithOutbox,
  type ChannelOutboxEntry,
} from '@/modules/bots/core/rules/channel-outbox';

const at = '2026-12-03T10:00:00.000Z';

function message(id: string, patch: Partial<ChannelMessage> = {}): ChannelMessage {
  return {
    id,
    channelId: 'c1',
    seq: 1,
    authorKind: 'owner',
    botId: null,
    authorName: 'Owner',
    role: 'owner',
    text: `Text ${id}`,
    status: 'done',
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

function channel(messages: ChannelMessage[]): Channel {
  return {
    id: 'c1',
    title: 'Launch',
    state: 'active',
    bearerId: 'g1',
    participants: ['g1', 'g2'],
    boardId: null,
    cardId: null,
    project: false,
    cardTitle: null,
    running: true,
    working: [],
    messageCount: messages.length,
    createdAt: at,
    updatedAt: at,
    messages,
  };
}

function entry(id: string, patch: Partial<ChannelOutboxEntry> = {}): ChannelOutboxEntry {
  return { id, channelId: 'c1', text: `Draft ${id}`, createdAt: at, state: 'sending', ...patch };
}

describe('the channel outbox (ADR 0216)', () => {
  it('shows a message on its way after the thread, once, until the gateway holds it', () => {
    const thread = threadWithOutbox(channel([message('m1')]), [
      entry('o1', {
        replyToId: 'm1',
        attachments: [{ name: 'a.txt', mimeType: 'text/plain', dataBase64: 'YQ==' }],
      }),
      entry('x', { channelId: 'other' }),
    ]);
    expect(thread.map((row) => row.id)).toEqual(['m1', 'o1']);
    expect(thread[1]).toMatchObject({
      authorKind: 'owner',
      outbox: 'sending',
      replyToId: 'm1',
      fileName: 'a.txt',
    });
    const stored = threadWithOutbox(channel([message('m1'), message('o1')]), [entry('o1')]);
    expect(stored.map((row) => row.id)).toEqual(['m1', 'o1']);
    expect(stored[1]?.outbox).toBeUndefined();
  });

  it('keeps the thread as it is when nothing waits', () => {
    const open = channel([message('m1')]);
    expect(threadWithOutbox(open, [])).toBe(open.messages);
    expect(threadWithOutbox(open, [entry('m1')])).toBe(open.messages);
  });

  it('lets go of what the gateway stored, and keeps the rest and other channels', () => {
    const outbox = [entry('o1'), entry('o2', { state: 'failed' }), entry('o1', { channelId: 'b' })];
    expect(
      settleOutbox(outbox, channel([message('o1')])).map((row) => [row.channelId, row.id]),
    ).toEqual([
      ['c1', 'o2'],
      ['b', 'o1'],
    ]);
    expect(settleOutbox(outbox, channel([]))).toBe(outbox);
  });

  it('says how a message reached the golems', () => {
    const name = (id: string) => (id === 'g2' ? 'Tester' : 'Builder');
    const thread = threadWithOutbox(channel([]), [entry('o1'), entry('o2', { state: 'failed' })]);
    expect(deliveryLabel(thread[0]!, name)).toBe('Sending…');
    expect(deliveryLabel(thread[1]!, name)).toBe('Not sent');
    expect(deliveryLabel(message('a', { delivery: 'queued' }), name)).toBe(
      'Queued for the next turn',
    );
    expect(deliveryLabel(message('a', { delivery: 'steered', deliveredTo: 'g1' }), name)).toBe(
      'Steered to Builder',
    );
    expect(deliveryLabel(message('a', { delivery: 'steered', deliveredTo: 'g2' }), name)).toBe(
      'Steered to Tester',
    );
    expect(deliveryLabel(message('a'), name)).toBeNull();
  });
});

describe('postFailure', () => {
  it("gives the gateway's reason and says the message stays for Retry", () => {
    expect(
      postFailure(
        new GatewayRequestError(
          'invalid_channel',
          'The message is too long: at most 8000 characters',
        ),
      ),
    ).toBe(
      'The message was not sent: The message is too long: at most 8000 characters. It stays in the thread: Retry sends it again.',
    );
    expect(postFailure(new Error('Gateway unavailable'))).toBe(
      'The message was not sent: Gateway unavailable. It stays in the thread: Retry sends it again.',
    );
  });

  it("names the likely cause behind an older gateway's bare refusal", () => {
    const text = postFailure(
      new GatewayRequestError('invalid_channel', 'The channel request is invalid'),
    );
    expect(text).not.toContain('The channel request is invalid');
    expect(text).toContain('an invisible character pasted from a document');
    expect(text).toContain('Retry sends it again without them');
  });

  it('still says something for an error with no words', () => {
    expect(postFailure(new Error(''))).toBe(
      'The message was not sent. It stays in the thread: Retry sends it again.',
    );
    expect(postFailure('boom')).toContain('The message was not sent');
  });
});
