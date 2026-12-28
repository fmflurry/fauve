import { describe, expect, it } from 'vitest';
import { findSameLine, nearDuplicate, sameLine } from './near-duplicate.js';

describe('nearDuplicate', () => {
  it('matches the same line whatever its case, spacing, and punctuation', () => {
    expect(nearDuplicate('The owner likes tea.', '  the owner LIKES tea ')).toBe(true);
    expect(nearDuplicate('Rule.', 'rule')).toBe(true);
  });

  it('matches a line reworded with most of the same words', () => {
    expect(
      nearDuplicate(
        'Never push a notification for a routine CI alert on master.',
        'Do not push a notification for routine CI alerts on master.',
      ),
    ).toBe(true);
    expect(
      nearDuplicate(
        "Camille's son Max was born on 18 July 2020.",
        'Max, Camille’s son, was born 18 July 2020.',
      ),
    ).toBe(true);
  });

  it('keeps two different facts apart, even when they share a few words', () => {
    expect(
      nearDuplicate(
        "Camille's son Max was born on 18 July 2020.",
        "Camille's wife Sophie was born on 7 March 1990.",
      ),
    ).toBe(false);
    expect(nearDuplicate('Reply in French.', 'Reply in English.')).toBe(false);
  });

  it('never matches short lines on shared words alone', () => {
    expect(nearDuplicate('Likes green tea', 'Likes black tea')).toBe(false);
    expect(nearDuplicate('', '')).toBe(false);
  });

  it('takes a stricter share of shared words when asked, so one changed word keeps lines apart', () => {
    const strict = (a: string, b: string): boolean => nearDuplicate(a, b, 0.85);
    expect(
      strict(
        'Approve the wire transfer to the bank today',
        'Approve the wire transfer to the landlord today',
      ),
    ).toBe(false);
    expect(
      strict(
        'Your server disk is full, free space now',
        'Your server disk is almost full, free space soon',
      ),
    ).toBe(false);
    expect(
      strict('Camille prefers replies in French.', 'Camille prefers replies in English.'),
    ).toBe(false);
    expect(
      strict("Reply to Alice's mail about the contract", "Reply to Bob's mail about the contract"),
    ).toBe(false);
    expect(
      strict('The version workflow failed on master', 'The deploy workflow failed on master'),
    ).toBe(false);
    expect(
      strict(
        'The version workflow failed on master today',
        'The version workflow has failed on master today',
      ),
    ).toBe(true);
  });

  it('calls two lines the same only when their text is, whatever case and punctuation', () => {
    expect(sameLine('Lives in Lyon.', '  lives in lyon ')).toBe(true);
    expect(sameLine("Camille's wife is named Elise.", "Camille's wife is named Nora.")).toBe(false);
    expect(sameLine('Camille is allergic to peanuts', 'Camille is not allergic to peanuts')).toBe(
      false,
    );
    expect(sameLine('', '')).toBe(false);
  });

  it('finds the stored line a new one repeats word for word', () => {
    const stored = ['Lives in Lyon.', 'Likes tea.'];
    expect(findSameLine('likes tea', stored)).toBe('Likes tea.');
    expect(findSameLine('Likes green tea.', stored)).toBeNull();
  });
});
