import { describe, it, expect } from 'vitest';
import { parseShoppingChange, shoppingArticle, shoppingIntent } from './shopping.js';
import { parseBotStreamEvent } from './events.js';

describe('Shopping List', () => {
  it('accepts arbitrary products without deriving an aisle from the label', () => {
    expect(shoppingIntent('Ajoute des slips et des chaussettes à ma liste de course')).toEqual({
      type: 'add',
      labels: ['slips', 'chaussettes'],
    });
    expect(shoppingArticle('un slip')).toMatchObject({ aisle: undefined, quantity: '× 1' });
    expect(shoppingArticle('un slip', 'Vêtements').aisle).toBe('Vêtements');
    expect(shoppingIntent('Ajoute des tests et des logs')).toBeNull();
  });

  it('recognizes spoken additions with the list first and repeated verbs', () => {
    for (const text of [
      "Je rajoute sirop d'érable et beurre de cacahuète dans ma liste de courses.",
      "J’ajoute du sirop d'érable et du beurre de cacahuète à ma liste de courses.",
      "Dans ma liste de courses, rajoute sirop d'érable et rajoute aussi beurre de cacahuète.",
      "Sur la liste des courses ajoute du sirop d'érable, et mets du beurre de cacahuète !",
      "Ajoute du sirop d'érable et rajoute aussi du beurre de cacahuète à ma liste de courses.",
      "Courses : rajoute du sirop d'érable et aussi du beurre de cacahuète, s’il te plaît.",
    ]) {
      expect(shoppingIntent(text)).toEqual({
        type: 'add',
        labels: ["sirop d'érable", 'beurre de cacahuète'],
      });
    }
    expect(shoppingIntent('Dans ma liste de courses, mets 1,5 L de lait et ajoute 6 œufs')).toEqual(
      {
        type: 'add',
        labels: ['1,5 L de lait', '6 œufs'],
      },
    );
    for (const text of [
      'Ajoute les ingrédients pour une tarte à ma liste de courses.',
      'Ajoute de quoi faire des crêpes à ma liste de courses.',
      'Courses : du pain si on en manque',
      'Add milk if needed to my shopping list',
      'Je rajoute du lait.',
      'Je rajoute du lait dans ma liste de courses ?',
      'Je rajoute du lait si besoin dans ma liste de courses.',
      'Je rajoute du lait dans ma liste de courses Marché.',
      'Dans ma liste de courses, y a-t-il du lait ?',
      'Dans ma liste de courses, ne rajoute pas de lait.',
      'Dans ma liste de courses, rajoute du lait et retire le pain.',
      'Dans ma liste de courses, ajoute du lait si on en manque.',
      'Dans ma liste de courses Marché, ajoute du lait.',
    ])
      expect(shoppingIntent(text)).toBeNull();
  });

  it('accepts explicit lists, grocery additions and a request to shop', () => {
    for (const text of [
      'Courses : du café, 2 kg de riz',
      'Courses : du café, 2 kg de riz, merci.',
      '/courses café; 2 kg de riz',
      'Ajoute du café et 2 kg de riz à ma liste de courses.',
    ]) {
      expect(shoppingIntent(text)).toEqual({ type: 'add', labels: ['café', '2 kg de riz'] });
    }
    expect(shoppingIntent('Fais-moi les courses !')).toEqual({ type: 'prepare' });
    expect(shoppingIntent('Prépare mon panier de courses (liste n°22)')).toEqual({
      type: 'prepare',
      revision: 22,
    });
    expect(shoppingIntent('Montre-moi ma liste de courses')).toEqual({ type: 'show' });
    expect(shoppingIntent('Ajoute des tests à la suite')).toBeNull();
    expect(shoppingIntent('Ajoute un café au menu')).toBeNull();
    expect(shoppingIntent('Add the plugin')).toBeNull();
    expect(shoppingIntent('add support for milk in tests')).toBeNull();
    expect(shoppingIntent('Dis-moi comment ajouter du lait')).toBeNull();
  });
  it('groups products while keeping quantities and unfamiliar articles', () => {
    expect(shoppingArticle('2 kg de 海苔', 'Épicerie')).toMatchObject({
      name: '海苔',
      quantity: '2 kg',
      aisle: 'Épicerie',
    });
    expect(shoppingArticle('6 œufs')).toMatchObject({
      name: 'Œufs',
      quantity: '× 6',
      aisle: undefined,
    });
    expect(shoppingArticle('1,5 L de lait')).toMatchObject({ name: 'Lait', quantity: '1,5 L' });
    expect(shoppingArticle('Piles AA')).toMatchObject({
      name: 'Piles AA',
      quantity: '',
      aisle: undefined,
    });
  });
  it('validates writes and the event', () => {
    for (const input of [
      { type: 'add', labels: [] },
      { type: 'add', labels: ['a\nb'] },
      { type: 'check', id: '1', checked: 'false' },
      { type: 'edit', label: 'new', id: '1' },
      { type: 'finish', revision: -1 },
    ]) {
      expect(parseShoppingChange(input).success).toBe(false);
    }
    expect(parseBotStreamEvent({ type: 'shopping.changed' }).success).toBe(true);
  });
});
