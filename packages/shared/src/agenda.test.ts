import { describe, expect, it } from 'vitest';
import { agendaCommand, defaultCategories, eventCategory } from './agenda.js';

describe('Agenda classification', () => {
  const calendar = { id: 'work', name: 'Réunions', source: 'Exchange', writable: false };
  const classify = (title: string) => eventCategory(defaultCategories, { title })?.name;
  it('matches whole words, ignoring accents, case and punctuation', () => {
    expect(classify('REUNION d’équipe')).toBe('Réunions');
    expect(classify('R.-V. chez le médecin')).toBe('Santé');
    expect(classify('Demi-anniversaire')).toBe('Anniversaires');
    expect(classify('Lou🎂')).toBe('Anniversaires');
    expect(classify('Anniversairement')).toBeUndefined();
    expect(classify('Revoir la liste')).toBeUndefined();
  });

  it('prefers an explicit choice over Apple birthdays, then checks the title before the source', () => {
    const event = { title: 'Dentiste' };
    const apple = { ...calendar, birthdays: true };
    expect(eventCategory(defaultCategories, { title: 'Paul' }, calendar)?.name).toBe('Réunions');
    expect(eventCategory(defaultCategories, event, calendar)?.name).toBe('Santé');
    expect(eventCategory(defaultCategories, event, apple)?.id).toBe('birthday');
    expect(eventCategory(defaultCategories, event, apple, 'none')).toBeUndefined();
    expect(eventCategory(defaultCategories, event, apple, defaultCategories[1]!.id)?.name).toBe(
      'Réunions',
    );
  });

  it('accepts a manual-only category with one reminder and rejects duplicate names', () => {
    const revision = '6b2a403b-6e9a-41c5-8535-e3be1ab1dfd2';
    const category = { id: revision, name: 'Sport', keywords: [], day: '09:00', eve: null };
    const parse = (name: string) =>
      agendaCommand.safeParse({
        type: 'categories',
        revision,
        categories: [...defaultCategories, { ...category, name }],
      });
    expect(parse('Sport').success).toBe(true);
    expect(parse('  santé ').success).toBe(false);
  });
});
