import { describe, expect, it } from 'vitest';
import { browserExcerpt } from './browser-excerpt.js';

describe('browser excerpts', () => {
  it('favors complete relevant search results over a long region picker', () => {
    const regions = Array.from({ length: 100 }, (_, i) => 'Region ' + i).join('\n');
    const results = Array.from(
      { length: 20 },
      (_, i) => `WoW Forever guide ${i}\n${'Other topic '.repeat(11)}\nexample.com/guide-${i}`,
    );
    const match =
      'Engineering trainer — Buzzek\n' +
      'Artisan 225 '.repeat(12) +
      '\nwww.wow-professions.com/forever/engineering-trainers';
    const page = [regions, ...results, match].join('\n \n');
    const { body } = browserExcerpt(
      page,
      'Où est le PNJ pour passer 225 en ingénierie dans WoW Forever ?',
    );
    expect(body).toContain(match);
    expect(body).not.toContain('Region 1\n');
    expect(body.length).toBeLessThan(2500);
  });
  it('keeps short pages whole and pages without splitting an emoji', () => {
    expect(browserExcerpt('Short page', '')).toEqual({ body: 'Short page', note: '' });
    const page = 'x'.repeat(2399) + '🤖next';
    const first = browserExcerpt(page, '', 0);
    expect(first.note).toContain('offset 2399');
    expect(first.body + browserExcerpt(page, '', 2399).body).toBe(page);
    expect(browserExcerpt(page, '', page.length)).toEqual({ body: '', note: '' });
  });
});
