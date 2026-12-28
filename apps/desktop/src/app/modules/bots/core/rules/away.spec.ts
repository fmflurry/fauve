import { awayAfterMs, forgetAbsence, noteActive } from '@/modules/bots/core/rules/away';

const start = 1_800_000_000_000;

describe('noteActive', () => {
  beforeEach(() => localStorage.clear());

  it('tells nothing on a first visit or after a short break', () => {
    expect(noteActive('home', start)).toBeNull();
    expect(noteActive('home', start + awayAfterMs - 1)).toBeNull();
  });

  it('keeps the first start of an absence nobody read yet', () => {
    noteActive('home', start);
    const back = start + awayAfterMs;
    expect(noteActive('home', back)).toBe(start);
    expect(noteActive('home', back + 60_000)).toBe(start);
    expect(noteActive('home', back + 10 * awayAfterMs)).toBe(start);
  });

  it('forgets a read absence and follows each server alone', () => {
    noteActive('home', start);
    noteActive('home', start + awayAfterMs);
    forgetAbsence('home');
    expect(noteActive('home', start + awayAfterMs + 1)).toBeNull();
    expect(noteActive('work', start + awayAfterMs + 1)).toBeNull();
  });

  it('stays quiet when the browser refuses storage', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(noteActive('home', start)).toBeNull();
    read.mockRestore();
  });
});
