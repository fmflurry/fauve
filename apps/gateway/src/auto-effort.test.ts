import { describe, expect, it } from 'vitest';
import { estimateEffort, availableEffort, continuedEffort } from './auto-effort.js';

describe('adaptive reasoning for direct chat', () => {
  it.each([
    ['Où se trouve le PNJ dans WoW Forever pour passer au-dessus de 225 en ingénierie ?', 'high'],
    ['Where is the NPC?', 'high'],
    ['test', 'low'],
    ['Ping !', 'low'],
    ['lance les tests', 'high'],
    ['Quelle heure est-il à Tokyo ?', 'low'],
    ['Compare ces cinq ordinateurs selon mes besoins', 'high'],
    ['Montre-moi pourquoi cette erreur se produit', 'high'],
    ['Où est le bug de sécurité ?', 'high'],
    ['Et maintenant ?', 'high'],
    ['Repense toute l’architecture de mon application', 'max'],
    ['Show me an architectural redesign', 'max'],
  ])('classifies %s', (text, level) => expect(estimateEffort(text)).toBe(level));
  it.each([
    'Où se trouve le PNJ pour passer 225 en ingénierie ?',
    'Quel est le nom du maître ingénieur de Gadgetzan ?',
    'Who is the engineering trainer in Gadgetzan?',
    'Find the MDN reference for Promise.all',
    'Recherche la documentation de Python sur les fichiers',
  ])('starts a lookup at low only with a matching page for %s', (question) => {
    expect(estimateEffort(question)).toBe('high');
    expect(estimateEffort(question, { source: 'site' })).toBe('high');
    expect(estimateEffort(question, { source: 'page' })).toBe('low');
  });

  it('keeps task complexity and simple transformations independent of source availability', () => {
    expect(estimateEffort('Localise le PNJ', { gameMap: true, source: 'page' })).toBe('low');
    expect(estimateEffort('Localise le PNJ', { gameMap: true })).toBe('high');
    expect(estimateEffort('Where is it?', { attachments: true, source: 'page' })).toBe('high');
    expect(estimateEffort('Compare les deux guides, puis trouve le PNJ', { source: 'page' })).toBe(
      'high',
    );
    expect(estimateEffort('Find an architectural redesign', { source: 'page' })).toBe('max');
    expect(estimateEffort('Traduis « où est le PNJ ? »')).toBe('low');
  });

  it('takes extra context and a changed difficulty into account without adding a prompt', () => {
    expect(estimateEffort('test', { standalone: false })).toBe('high');
    expect(estimateEffort('test', { attachments: true })).toBe('high');
    expect(estimateEffort('Where is it?', { attachments: true })).toBe('high');
    const call = { title: 'read', input: 'page' };
    expect(continuedEffort('low', [call, call], false)).toBe('low');
    expect(continuedEffort('low', [call, call, call], false)).toBe('high');
    expect(
      continuedEffort(
        'low',
        [
          { title: 'lookup', status: 'failed' },
          { title: 'open', status: 'failed' },
        ],
        false,
      ),
    ).toBe('high');
    expect(continuedEffort('low', [], true)).toBe('high');
    expect(continuedEffort('max', [], true)).toBe('max');
  });
  it('maps to levels supported by this model and leaves unknown options alone', () => {
    expect(availableEffort('max', ['low', 'high', 'xhigh'])).toBe('xhigh');
    expect(availableEffort('low', ['medium', 'high'])).toBe('medium');
    expect(availableEffort('low', ['unknown', 'high'])).toBeUndefined();
    expect(availableEffort('high', [])).toBeUndefined();
  });
});
