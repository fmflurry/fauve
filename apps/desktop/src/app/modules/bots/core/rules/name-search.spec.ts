import {
  foldText,
  matchesName,
  nameMatch,
  rankedByName,
  searchWords,
} from '@/modules/bots/core/rules/name-search';

describe('name search', () => {
  it('folds case and accents', () => {
    expect(foldText('Développeur ÉLAN')).toBe('developpeur elan');
    expect(searchWords('  Gol   DÉV ')).toEqual(['gol', 'dev']);
  });

  it('finds a word anywhere in the name, in any order', () => {
    expect(matchesName('Fauve Dev', 'dev')).toBe(true);
    expect(matchesName('Fauve Dev', 'fa')).toBe(true);
    expect(matchesName('Fauve Dev', 'fau dev')).toBe(true);
    expect(matchesName('Fauve Dev', 'dev fau')).toBe(true);
    expect(matchesName('Camille Durand', 'durand')).toBe(true);
    expect(matchesName('Camille Durand', 'DURA')).toBe(true);
    expect(matchesName('Développeur', 'deve')).toBe(true);
    expect(matchesName('Developer', 'dév')).toBe(true);
    expect(matchesName('Fauve Dev', 'ops')).toBe(false);
    expect(matchesName('Fauve Dev', 'dev ops')).toBe(false);
  });

  it('matches everything on an empty query', () => {
    expect(nameMatch('Anything', '')).toBe(0);
    expect(nameMatch('Anything', '   ')).toBe(0);
  });

  it('ranks the name start, then a word start, then inside a word', () => {
    const start = nameMatch('Dev Box', 'dev');
    const word = nameMatch('Fauve Dev', 'dev');
    const inside = nameMatch('Redevance', 'dev');
    expect(start).not.toBeNull();
    expect(start!).toBeLessThan(word!);
    expect(word!).toBeLessThan(inside!);
    expect(nameMatch('Redev Dev', 'dev')).toBe(word);
    expect(nameMatch('Fauve-Dev', 'dev')).toBe(word);
  });

  it('keeps the order of equal matches and drops the rest', () => {
    const names = ['Redevance', 'Fauve Dev', 'Mail', 'Dev Box', 'Old Dev'];
    expect(rankedByName(names, 'dev', (name) => name)).toEqual([
      'Dev Box',
      'Fauve Dev',
      'Old Dev',
      'Redevance',
    ]);
    expect(rankedByName(names, '', (name) => name)).toEqual(names);
  });
});
