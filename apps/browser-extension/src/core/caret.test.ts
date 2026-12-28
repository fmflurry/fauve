import { describe, expect, it } from 'vitest';
import { insertAtCaret } from './caret';

describe('insertAtCaret', () => {
  it('adds a space where the words would touch a word', () => {
    expect(insertAtCaret('Helloworld', 'big', 5)).toEqual({ value: 'Hello big world', caret: 9 });
  });

  it('adds no space at the edges or next to a space', () => {
    expect(insertAtCaret('', ' Hi ', 0)).toEqual({ value: 'Hi', caret: 2 });
    expect(insertAtCaret('Say ', 'hi', 4)).toEqual({ value: 'Say hi', caret: 6 });
  });

  it('replaces the selected text', () => {
    expect(insertAtCaret('a XX b', 'yes', 2, 4)).toEqual({ value: 'a yes b', caret: 5 });
  });
});
