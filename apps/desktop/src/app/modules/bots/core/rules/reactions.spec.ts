import { describe, expect, it } from 'vitest';
import { toggledReactions } from '@/modules/bots/core/rules/reactions';

describe('toggledReactions', () => {
  it('adds a reaction the message lacks, at the end', () => {
    expect(toggledReactions(undefined, '👍')).toEqual(['👍']);
    expect(toggledReactions(['❤️'], '👍')).toEqual(['❤️', '👍']);
  });

  it('takes off a reaction the message has, keeping the others in order', () => {
    expect(toggledReactions(['❤️', '👍', '😂'], '👍')).toEqual(['❤️', '😂']);
    expect(toggledReactions(['👍'], '👍')).toEqual([]);
  });
});
