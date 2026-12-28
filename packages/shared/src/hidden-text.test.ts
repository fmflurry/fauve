import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseCreateCardRequest } from './boards.js';
import { parseCreateChannelRequest, parsePostChannelMessageRequest } from './channels.js';
import { isVisibleLine, isVisibleText, stripHiddenText } from './hidden-text.js';
import { parseSendMessageRequest } from './protocol.js';
import { describeRequestIssue } from './request-issues.js';
import { parseSendSketchRequest } from './sketches.js';

const pasted = 'Read Domain-\u00ad\u200bDriven\uFEFF Design';
const developer = '\u{1f469}\u200d\u{1f4bb}';
const rainbow = '\u{1f3f3}\ufe0f\u200d\u{1f308}';
const heart = '\u2764\ufe0f';

describe('stripHiddenText', () => {
  it('removes the soft hyphen, zero-width space, word joiner, and byte order mark', () => {
    expect(stripHiddenText(pasted)).toBe('Read Domain-Driven Design');
    expect(stripHiddenText('a\u2060b\u200cc\u200ed')).toBe('abcd');
  });

  it('keeps an emoji joined with ZWJ and its emoji selector', () => {
    expect(stripHiddenText(`${developer} ${rainbow} ${heart}`)).toBe(
      `${developer} ${rainbow} ${heart}`,
    );
    expect(stripHiddenText('#\ufe0f\u20e3')).toBe('#\ufe0f\u20e3');
  });

  it('removes bidi overrides and isolates and the tag characters', () => {
    expect(stripHiddenText('pay \u202eevil\u202c now')).toBe('pay evil now');
    expect(stripHiddenText('a\u2066b\u2069c\u200fd')).toBe('abcd');
    expect(stripHiddenText('ok\u{e0001}\u{e0069}\u{e0067}\u{e006e}\u{e007f}')).toBe('ok');
  });

  it('removes controls, private use, unassigned, lone surrogates, and other selectors', () => {
    expect(stripHiddenText('a\u0007b\u001b[31mc\u007f')).toBe('ab[31mc');
    expect(stripHiddenText('a\ue000b\u{10ffff}c')).toBe('abc');
    expect(stripHiddenText('a\ud800b\udc00c')).toBe('abc');
    expect(stripHiddenText('a\ufe00b\u{e0100}c\u180bd')).toBe('abcd');
  });

  it('keeps tab and line breaks and turns the line and paragraph separators into a break', () => {
    expect(stripHiddenText('a\tb\r\nc')).toBe('a\tb\r\nc');
    expect(stripHiddenText('a\u2028b\u2029c')).toBe('a\nb\nc');
  });

  it('leaves what it cleaned visible and changes nothing in plain text', () => {
    const cleaned = stripHiddenText(`${pasted} \u202e\u{e0041}\u2028`);
    expect(isVisibleText(cleaned)).toBe(true);
    expect(isVisibleText(pasted)).toBe(false);
    expect(stripHiddenText('Élan, naïve café — 日本語 ✓')).toBe('Élan, naïve café — 日本語 ✓');
  });

  it('keeps a line field strict on breaks, tabs, and selectors', () => {
    expect(isVisibleLine('Launch')).toBe(true);
    expect(isVisibleLine('La\nunch')).toBe(false);
    expect(isVisibleLine('La\tunch')).toBe(false);
    expect(isVisibleLine(heart)).toBe(false);
  });
});

describe('owner text in requests', () => {
  it('accepts a pasted channel message and stores it without the hidden characters', () => {
    const parsed = parsePostChannelMessageRequest({ text: pasted });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.text).toBe('Read Domain-Driven Design');
  });

  it('keeps ZWJ emoji and FE0F, and removes bidi and tag characters, in a channel message', () => {
    const parsed = parsePostChannelMessageRequest({
      text: `${developer} ${rainbow} ${heart} \u202eok\u{e0041}`,
    });
    expect(parsed.data?.text).toBe(`${developer} ${rainbow} ${heart} ok`);
  });

  it('cleans the first message and the title of a new channel', () => {
    const parsed = parseCreateChannelRequest({
      title: 'Domain-\u00adDriven',
      bearerId: 'g1',
      message: pasted,
    });
    expect(parsed.data).toMatchObject({
      title: 'Domain-Driven',
      message: 'Read Domain-Driven Design',
    });
  });

  it('refuses a channel message that is only hidden characters, as an empty one', () => {
    expect(parsePostChannelMessageRequest({ text: '\u200b\uFEFF\u00ad' }).success).toBe(false);
  });

  it('cleans a golem chat message', () => {
    const parsed = parseSendMessageRequest({ content: pasted });
    expect(parsed.success && parsed.data.content).toBe('Read Domain-Driven Design');
    expect(parseSendMessageRequest({ content: `${developer} \u202e` }).success).toBe(true);
    expect(parseSendMessageRequest({ content: '\u200b' }).success).toBe(false);
  });

  it('cleans a board card task and a sketch note', () => {
    expect(
      parseCreateCardRequest({ title: 'Domain-\u200bDriven', description: pasted }).data,
    ).toMatchObject({ title: 'Domain-Driven', description: 'Read Domain-Driven Design' });
    expect(parseSendSketchRequest({ golemId: 'g1', mode: 'cards', note: pasted }).data?.note).toBe(
      'Read Domain-Driven Design',
    );
  });
});

describe('describeRequestIssue', () => {
  const issue = (schema: z.ZodType, value: unknown) => {
    const parsed = schema.safeParse(value);
    return parsed.success ? null : describeRequestIssue(parsed.error);
  };

  it('names the field and why it was refused', () => {
    const text = z.strictObject({ text: z.string().trim().min(1).max(5) });
    expect(issue(text, { text: ' ' })).toBe('The message is empty');
    expect(issue(text, { text: 'abcdef' })).toBe('The message is too long: at most 5 characters');
    const title = z.strictObject({
      title: z.string().refine((value) => !value.includes('\n'), 'hidden character'),
    });
    expect(issue(title, { title: 'a\nb' })).toBe(
      'The title has a character that cannot be sent here, such as a line break, a tab, or an emoji selector',
    );
  });

  it('gives nothing when no text field is at fault', () => {
    expect(issue(z.strictObject({ id: z.uuid() }), { id: 'x' })).toBeNull();
    expect(issue(z.string().min(1), '')).toBeNull();
  });

  it('explains why a real channel message was refused', () => {
    const parsed = parsePostChannelMessageRequest({ text: 'x'.repeat(8001) });
    expect(parsed.success).toBe(false);
    expect(parsed.error && describeRequestIssue(parsed.error)).toBe(
      'The message is too long: at most 8000 characters',
    );
  });
});
