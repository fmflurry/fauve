import type { Board, BoardSummary, Channel, ChannelSummary } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  boardProgress,
  boardTalk,
  boardsTalk,
  channelTalk,
  channelsTalk,
  placeAt,
  placeLink,
  pluginTalk,
  pluginsTalk,
  sketchesTalk,
} from '@/modules/bots/core/rules/places';

const none = { backlog: 0, todo: 0, running: 0, review: 0, done: 0, failed: 0 };
const summary = (counts: Partial<BoardSummary['counts']> = {}, blockedCount = 0): BoardSummary =>
  ({ id: 'web', name: 'Website', counts: { ...none, ...counts }, blockedCount }) as BoardSummary;
const board = (...columns: string[]): Board =>
  ({ cards: columns.map((column) => ({ column })) }) as Board;
const channel = (over: Partial<Channel>): Channel =>
  ({ bearerId: 'po', participants: ['po'], running: false, ...over }) as Channel;
const nameOf = (id: string): string | null =>
  ({ po: 'Product owner', coder: 'Coder', scout: 'Scout' })[id] ?? null;
const labels = (talk: { ideas: readonly { label: string }[] }): string[] =>
  talk.ideas.map((idea) => idea.label);

describe('the address of a place', () => {
  it('is read back as it was written', () => {
    for (const place of [
      { kind: 'boards', id: null },
      { kind: 'boards', id: 'web' },
      { kind: 'channels', id: 'a b/c' },
      { kind: 'threads', id: 't' },
      { kind: 'threads', id: null },
      { kind: 'sketches', id: 's1' },
      { kind: 'plugins', id: 'my books' },
    ] as const) {
      expect(placeAt(placeLink(place))).toEqual(place);
    }
  });

  it('is none for the rest of the app', () => {
    expect(placeAt('/')).toBeNull();
    expect(placeAt('/settings?plugin=books')).toBeNull();
    expect(placeAt('/boards/web/cards?cardId=c1#top')).toEqual({ kind: 'boards', id: 'web' });
    expect(placeAt('/boards/%E0%A4%A')).toEqual({ kind: 'boards', id: null });
  });
});

describe('what the golem says of the boards', () => {
  it('tells what waits for the owner first', () => {
    expect(boardsTalk([]).line).toContain('No board yet');
    expect(boardsTalk([summary({ todo: 3 })]).line).toBe('One project, and nothing waits for you.');
    expect(boardsTalk([summary({ review: 1, running: 1 }), summary({ review: 1 })]).line).toBe(
      'One card at work and 2 cards for you to review.',
    );
  });

  it('tells where one board stands, and offers what can be done there', () => {
    expect(boardTalk(board()).line).toContain('Nothing here yet');
    expect(boardTalk(board('done', 'done')).line).toBe('2 of 2 done.');
    expect(boardTalk(board('done', 'review', 'failed')).line).toBe(
      '1 of 3 done, one card for you to review.',
    );
    expect(boardTalk(board('failed', 'running')).line).toBe('0 of 2 done, one card stuck.');
    expect(boardTalk(board('done', 'todo', 'blocked')).line).toBe(
      '1 of 3 done, one card to start.',
    );
    expect(boardTalk(board('done', 'blocked', 'blocked')).line).toBe(
      '1 of 3 done, 2 cards blocked.',
    );
    expect(labels(boardTalk(board('todo')))).toContain('Start what is ready');
    expect(labels(boardTalk(board('blocked')))).not.toContain('Start what is ready');
    expect(labels(boardTalk(board('done')))).not.toContain('Start what is ready');
  });

  it('draws the progress in the order of the work', () => {
    expect(boardProgress(summary())).toEqual({ parts: [], line: 'No card yet' });
    expect(boardProgress(summary({ done: 1, failed: 1, todo: 1, backlog: 1 }))).toEqual({
      parts: [
        { kind: 'done', cards: 1 },
        { kind: 'failed', cards: 1 },
        { kind: 'ahead', cards: 2 },
      ],
      line: '1 of 4 done · 1 stuck',
    });
    expect(boardProgress(summary({ done: 1, todo: 1 }, 2))).toEqual({
      parts: [
        { kind: 'done', cards: 1 },
        { kind: 'ahead', cards: 3 },
      ],
      line: '1 of 4 done · 2 blocked',
    });
  });
});

describe('what the golem says of the channels', () => {
  const one = (over: Partial<ChannelSummary>): ChannelSummary =>
    ({ title: 'Payment page', state: 'active', running: false, ...over }) as ChannelSummary;

  it('tells which one is at work, without the archived ones', () => {
    expect(channelsTalk([one({ state: 'archived', running: true })]).line).toContain(
      'around one question',
    );
    expect(channelsTalk([one({})]).line).toBe('One channel, all quiet.');
    expect(channelsTalk([one({ running: true }), one({})]).line).toBe(
      'They are at work in Payment page.',
    );
    expect(channelsTalk([one({ running: true }), one({ running: true })]).line).toContain('2');
  });

  it('names who leads and who helps', () => {
    expect(channelTalk(channel({}), nameOf).line).toBe('Product owner leads this one.');
    const busy = channel({ participants: ['po', 'coder', 'scout', 'gone'], running: true });
    expect(channelTalk(busy, nameOf).line).toBe(
      'Product owner leads this one with Coder and Scout. They are at work.',
    );
    expect(labels(channelTalk(busy, nameOf))).toContain('Stop it');
    expect(channelTalk(channel({ bearerId: null, participants: [] }), nameOf).line).toBe(
      'Nobody leads this channel.',
    );
  });
});

describe('what the golem says of the sketches and the plugins', () => {
  it('counts them, and invites when there is none', () => {
    expect(sketchesTalk(0).line).toContain('Draw it by hand');
    expect(sketchesTalk(2).line).toContain('2 sketches');
    expect(pluginsTalk(0).line).toContain('No plugin yet');
    expect(pluginsTalk(1).line).toBe('One plugin. I read and fill them for you.');
    expect(pluginTalk('Books', null).line).toBe('Here is Books.');
    expect(pluginTalk('Books', 0).line).toContain('Nothing in Books yet');
    expect(pluginTalk('Books', 1).line).toBe('One entry in Books.');
    expect(pluginTalk('Books', 12).ideas[0]?.text).toBe('Add to Books: ');
  });
});
