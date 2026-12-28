import { describe, expect, it } from 'vitest';
import { mentionedNames, splitMentions } from './mentions.js';

const names = ['Docteur Golem', 'Docteur', 'Chef des Golems'];

describe('splitMentions', () => {
  it('splits a known @name out of the text, the longest name first', () => {
    expect(splitMentions('Ask @Docteur Golem, please.', names)).toEqual([
      { text: 'Ask ' },
      { mention: 'Docteur Golem', raw: '@Docteur Golem' },
      { text: ', please.' },
    ]);
  });

  it('matches any case and keeps the stored name', () => {
    expect(splitMentions('@docteur golem hi', names)).toEqual([
      { mention: 'Docteur Golem', raw: '@docteur golem' },
      { text: ' hi' },
    ]);
  });

  it('falls back to a shorter name when the longer one does not end on a boundary', () => {
    expect(splitMentions('@Docteur Golemish', names)).toEqual([
      { mention: 'Docteur', raw: '@Docteur' },
      { text: ' Golemish' },
    ]);
  });

  it('leaves an email, an unknown name, and a name glued to more letters as text', () => {
    for (const text of ['mail me@Doctor', 'hi @Nobody', '@Doctors', 'a @ b']) {
      expect(splitMentions(text, names)).toEqual([{ text }]);
    }
  });

  it('returns no parts for empty text and ignores blank names', () => {
    expect(splitMentions('', names)).toEqual([]);
    expect(splitMentions('@ x', ['', ' '])).toEqual([{ text: '@ x' }]);
  });
});

describe('mentionedNames', () => {
  it('lists each mentioned name once, in order', () => {
    expect(mentionedNames('@Docteur Golem and @Chef des Golems, @docteur golem', names)).toEqual([
      'Docteur Golem',
      'Chef des Golems',
    ]);
  });
});
