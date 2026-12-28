import { describe, expect, it } from 'vitest';
import { hookAddition, hookMaxDepth, routineContent } from './routines.js';

describe('hookAddition', () => {
  it('keeps a body that is only text as the text itself', () => {
    expect(hookAddition({ text: 'from curl' })).toBe('from curl');
  });

  it('adds nothing for an empty body', () => {
    expect(hookAddition({})).toBe('');
    expect(hookAddition(null)).toBe('');
    expect(hookAddition(undefined)).toBe('');
  });

  it('passes a structured event whole, so the golem knows where to reply', () => {
    const event = {
      type: 'teams.bot',
      data: { conversationId: '19:abc@thread.v2', messageId: '42', text: '/bot hi' },
    };
    expect(JSON.parse(hookAddition(event) ?? 'null')).toEqual(event);
  });

  it('passes text with other fields as JSON, not only the text', () => {
    const body = { text: 'hi', chat: 'x' };
    expect(JSON.parse(hookAddition(body) ?? 'null')).toEqual(body);
  });

  it('refuses a body nested too deep to write back as JSON', () => {
    const deep = JSON.parse('['.repeat(8000) + ']'.repeat(8000));
    expect(hookAddition(deep)).toBeNull();
  });

  it('refuses by depth, not by whether JSON.stringify runs out of stack', () => {
    const deep = JSON.parse('['.repeat(1000) + ']'.repeat(1000)) as unknown;
    expect(JSON.stringify(deep)).toHaveLength(2000);
    expect(hookAddition(deep)).toBeNull();
  });

  it('keeps a body at the depth limit and refuses one level more', () => {
    const at = JSON.parse('['.repeat(hookMaxDepth) + ']'.repeat(hookMaxDepth)) as unknown;
    expect(hookAddition(at)).toBe('['.repeat(hookMaxDepth) + ']'.repeat(hookMaxDepth));
    expect(hookAddition([at])).toBeNull();
    const objects = JSON.parse(
      '{"a":'.repeat(hookMaxDepth - 1) + '{}' + '}'.repeat(hookMaxDepth - 1),
    );
    expect(hookAddition(objects)).not.toBeNull();
    expect(hookAddition({ a: objects })).toBeNull();
  });

  it('passes a non-string text, an array, or a scalar as JSON', () => {
    expect(hookAddition({ text: 3 })).toBe('{"text":3}');
    expect(hookAddition([1, 2])).toBe('[1,2]');
    expect(hookAddition('raw')).toBe('"raw"');
  });
});

describe('routineContent', () => {
  it('appends the addition on its own line, or keeps the prompt alone', () => {
    expect(routineContent('prompt', ' extra ')).toBe('prompt\nextra');
    expect(routineContent('prompt', '  ')).toBe('prompt');
    expect(routineContent('prompt')).toBe('prompt');
  });
});
