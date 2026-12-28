import { describe, expect, it } from 'vitest';
import { parseBotStreamEvent } from './events.js';
import { parsePlace } from './places.js';

describe('places', () => {
  it('reads a list and one entry of it', () => {
    expect(parsePlace({ kind: 'boards', id: null })).toEqual({ kind: 'boards', id: null });
    expect(parsePlace({ kind: 'plugins', id: 'books' })).toEqual({ kind: 'plugins', id: 'books' });
  });

  it('refuses a place this app does not have', () => {
    expect(parsePlace({ kind: 'settings', id: null })).toBeNull();
    expect(parsePlace({ kind: 'boards' })).toBeNull();
    expect(parsePlace({ kind: 'boards', id: '' })).toBeNull();
    expect(parsePlace(undefined)).toBeNull();
  });

  it('carries the place a golem opens on the event stream', () => {
    const event = { type: 'bot.show', botId: 'onyx', place: { kind: 'channels', id: 'pay' } };
    expect(parseBotStreamEvent(event)).toEqual({ success: true, data: event });
    expect(parseBotStreamEvent({ ...event, place: { kind: 'x', id: null } }).success).toBe(false);
  });
});
