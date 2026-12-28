import { earlierAnchor, windowStart } from '@/modules/bots/core/rules/transcript-window';

const chat = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `m${index}` }));

describe('transcript window', () => {
  it('draws a short chat whole', () => {
    expect(windowStart(chat(5), null, 30)).toBe(0);
    expect(windowStart([], null, 30)).toBe(0);
  });

  it('draws only the newest page of a long chat', () => {
    expect(windowStart(chat(100), null, 30)).toBe(70);
  });

  it('starts at the anchor, so a new message pushes nothing out', () => {
    expect(windowStart(chat(100), 'm40', 30)).toBe(40);
    expect(windowStart(chat(101), 'm40', 30)).toBe(40);
  });

  it('holds a full page when the anchor is among the newest messages', () => {
    expect(windowStart(chat(100), 'm95', 30)).toBe(70);
  });

  it('falls back to the newest page when the anchor is gone', () => {
    expect(windowStart(chat(100), 'deleted', 30)).toBe(70);
  });

  it('moves the anchor one page up, and stops at the first message', () => {
    expect(earlierAnchor(chat(100), 70, 30)).toBe('m40');
    expect(earlierAnchor(chat(100), 10, 30)).toBe('m0');
    expect(earlierAnchor(chat(100), 0, 30)).toBeNull();
  });
});
