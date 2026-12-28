import { describe, expect, it } from 'vitest';
import { fitPrompt, splitText } from './text-budget.js';

describe('fitPrompt', () => {
  it('keeps a text that fits whole', () => {
    expect(fitPrompt('short', 10)).toBe('short');
  });

  it('keeps the start and the end around a mark that counts what was left out', () => {
    const text = `HEAD${'m'.repeat(10_000)}TAIL`;
    const fitted = fitPrompt(text, 1_000);
    expect(fitted.length).toBeLessThanOrEqual(1_000);
    expect(fitted.startsWith('HEAD')).toBe(true);
    expect(fitted.endsWith('TAIL')).toBe(true);
    const left = Number(/\[… (\d+) characters left out/.exec(fitted)?.[1]);
    const mark = /\n\n\[…[^\]]*\]\n\n/.exec(fitted)?.[0] ?? '';
    expect(fitted.length - mark.length + left).toBe(text.length);
  });

  it('never cuts a surrogate pair in two', () => {
    const fitted = fitPrompt('😀'.repeat(5_000), 999);
    expect(fitted).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(fitted).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });
});

describe('splitText', () => {
  it('keeps a text that fits as one part', () => {
    expect(splitText('one part', 100)).toEqual(['one part']);
  });

  it('splits at a blank line, then a line, then a space, each part within the max', () => {
    const paragraphs = Array.from({ length: 30 }, (_, index) => `p${index} ${'w '.repeat(40)}`);
    const text = paragraphs.join('\n\n');
    const parts = splitText(text, 500);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(500);
      expect(part).toMatch(/^p\d+ /);
    }
    const words = (value: string) => value.split(/\s+/).filter((word) => word.length > 0);
    expect(words(parts.join('\n\n'))).toEqual(words(text));
  });

  it('splits a text with no space at the max, losing nothing', () => {
    const text = 'x'.repeat(2_345);
    const parts = splitText(text, 1_000);
    expect(parts.every((part) => part.length <= 1_000)).toBe(true);
    expect(parts.join('')).toBe(text);
  });

  it('closes a code fence at the end of a part and opens it again in the next', () => {
    const code = Array.from({ length: 200 }, (_, index) => `line ${index}`).join('\n');
    const text = `Intro.\n\n\`\`\`ts\n${code}\n\`\`\`\n\nOutro.`;
    const parts = splitText(text, 400);
    expect(parts.length).toBeGreaterThan(2);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(400);
      expect((part.match(/^```/gm) ?? []).length % 2).toBe(0);
    }
    expect(parts[1]?.startsWith('```ts\n')).toBe(true);
    const lines = parts
      .join('\n')
      .split('\n')
      .filter((line) => line.startsWith('line '));
    expect(lines).toEqual(code.split('\n'));
  });

  it('never cuts a surrogate pair in two', () => {
    const parts = splitText('😀'.repeat(3_000), 1_001);
    expect(parts.join('')).toBe('😀'.repeat(3_000));
    for (const part of parts) {
      expect(part).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
    }
  });
});
