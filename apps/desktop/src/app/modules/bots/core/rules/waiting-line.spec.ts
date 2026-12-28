import { withoutWaitingLine } from '@/modules/bots/core/rules/waiting-line';

describe('withoutWaitingLine', () => {
  it('hides the trailing CARD WAITING line of a stored reply', () => {
    expect(
      withoutWaitingLine('PR #364 est ouverte.\n\nCARD WAITING: #364 attend le merge de Shipper\n'),
    ).toBe('PR #364 est ouverte.');
    expect(withoutWaitingLine('Started it.\ncard waiting: the /ship session')).toBe('Started it.');
  });

  it('keeps a reply that does not end with one, or is nothing else', () => {
    expect(withoutWaitingLine('CARD WAITING: the session\nIt finished: PR #12 is open.')).toBe(
      'CARD WAITING: the session\nIt finished: PR #12 is open.',
    );
    expect(withoutWaitingLine('CARD WAITING: the session')).toBe('CARD WAITING: the session');
    expect(withoutWaitingLine('Hello')).toBe('Hello');
  });
});
