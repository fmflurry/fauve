import { describe, expect, it, vi } from 'vitest';
import { answerItems, copyItem, openMenuUnder } from '@/modules/bots/presentation/message-menu';

describe('message menu (ADR 0212)', () => {
  it('lists React…, Reply, and Forward… only when the host can forward, each running its flow', () => {
    const react = vi.fn();
    const reply = vi.fn();
    const forward = vi.fn();
    expect(answerItems({ react, reply }).map((item) => item.label)).toEqual(['React…', 'Reply']);
    const items = answerItems({ react, reply, forward });
    expect(items.map((item) => item.label)).toEqual(['React…', 'Reply', 'Forward…']);
    for (const item of items) {
      void item.run();
    }
    expect([react, reply, forward].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('Copy message copies the words it was given', async () => {
    const write = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: write } });
    try {
      const item = copyItem('Draft ready');
      expect(item.label).toBe('Copy message');
      await item.run();
      expect(write).toHaveBeenCalledWith('Draft ready');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the … button sends a right-click from under itself, to its row', () => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    row.append(button);
    button.getBoundingClientRect = () => new DOMRect(40, 10, 20, 30);
    const seen: MouseEvent[] = [];
    row.addEventListener('contextmenu', (event) => seen.push(event));
    button.addEventListener('click', (event) => openMenuUnder(event));
    button.click();
    expect(seen.map((event) => [event.clientX, event.clientY])).toEqual([[40, 40]]);
  });
});
