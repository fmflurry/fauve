import { describe, expect, it } from 'vitest';
import { foldText, parseSearchQuery, searchExcerpt, searchTerms } from './search.js';

describe('search', () => {
  it('ignores accents, capitals and repeated words', () => {
    expect(foldText('Été À Noël')).toBe('ete a noel');
    expect(searchTerms('  Été été  DEVIS ')).toEqual(['ete', 'devis']);
  });

  it('accepts 2 to 200 characters once trimmed', () => {
    expect(parseSearchQuery(' a ').success).toBe(false);
    expect(parseSearchQuery(' ab ').data).toBe('ab');
    expect(parseSearchQuery('a'.repeat(201)).success).toBe(false);
  });

  it('marks the original text around the first match', () => {
    expect(searchExcerpt('🎉 L’ÉTÉ arrive\nbientôt', ['ete'])).toEqual({
      before: '🎉 L’',
      match: 'ÉTÉ',
      after: ' arrive bientôt',
    });
  });

  it('cuts a long text on both sides', () => {
    const cut = searchExcerpt(`${'a'.repeat(200)} devis ${'b'.repeat(200)}`, ['devis']);
    expect(cut?.before.startsWith('…')).toBe(true);
    expect(cut?.after.endsWith('…')).toBe(true);
    expect(cut?.before.length).toBeLessThanOrEqual(61);
  });

  it('needs every word', () => {
    expect(searchExcerpt('le devis', ['devis', 'plombier'])).toBeNull();
    expect(searchExcerpt('le devis', [])).toBeNull();
  });
});
