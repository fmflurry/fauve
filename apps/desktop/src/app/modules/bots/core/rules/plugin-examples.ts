import {
  agendaPlugin,
  pluginSample,
  type PluginValues,
  type UserPluginManifest,
} from '@fauve/shared';

export type PluginExample = {
  title: string;
  idea: string;
  manifest: UserPluginManifest;
  values: PluginValues;
};

export const pluginExamples: PluginExample[] = [
  {
    title: 'Courses',
    idea: 'Je veux noter les articles à acheter, indiquer la quantité et cocher ce que j’ai mis dans mon panier.',
    manifest: {
      format: 1,
      id: 'mes-courses',
      name: 'Mes courses',
      version: '1.0.0',
      description: 'Les articles à acheter et ce qui est déjà dans mon panier.',
      fields: [
        { key: 'article', label: 'Article', type: 'text' },
        { key: 'quantite', label: 'Quantité', type: 'text' },
        { key: 'pris', label: 'Dans le panier', type: 'checkbox' },
      ],
      actions: [{ key: 'panier', label: 'Cocher ou décocher', operation: 'toggle', field: 'pris' }],
    },
    values: { article: 'Lait d’avoine', quantite: '2 briques', pris: false },
  },
  {
    title: 'Agenda',
    idea: 'Je veux voir mes rendez-vous par mois et synchroniser mes calendriers iCloud depuis le Mac.',
    manifest: agendaPlugin,
    values: {
      titre: 'Déjeuner',
      date: new Date().toLocaleDateString('sv-SE'),
      lieu: 'Terrasse',
      fait: false,
      note: 'Réserver une table.',
    },
  },
  {
    title: 'Lectures',
    idea: 'Je veux garder une liste des livres à lire et marquer chaque livre comme lu quand je le termine.',
    manifest: pluginSample,
    values: { titre: 'Le Petit Prince', lu: false },
  },
  {
    title: 'Sport',
    idea: 'Je veux compter mes séances par activité, avec un bouton pour ajouter une séance à chaque entraînement.',
    manifest: {
      format: 1,
      id: 'mes-entrainements',
      name: 'Mes entraînements',
      version: '1.0.0',
      description: 'Un compteur de séances pour chaque activité.',
      fields: [
        { key: 'sport', label: 'Activité', type: 'text' },
        { key: 'total', label: 'Séances', type: 'number' },
      ],
      actions: [
        {
          key: 'plus',
          label: 'Ajouter une séance',
          operation: 'increment',
          field: 'total',
          value: 1,
        },
      ],
    },
    values: { sport: 'Escalade', total: 3 },
  },
];

export function pluginSlug(name: string) {
  const id = name
    .normalize('NFD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-|-$/g, '');
  return /^[a-z].+/.test(id) && !['catalog', 'shopping', 'shopping-list'].includes(id)
    ? id
    : ('plugin-' + (id || 'perso')).slice(0, 40);
}
