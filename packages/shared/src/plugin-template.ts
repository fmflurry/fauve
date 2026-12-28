import { z } from 'zod';
import type { UserPluginManifest } from './user-plugins.js';

const appearance = {
  layout: z.enum(['list', 'cards', 'grid']),
  density: z.enum(['compact', 'normal', 'airy']),
  textSize: z.enum(['normal', 'large']),
  accent: z.enum(['default', 'blue', 'green', 'purple', 'pink', 'yellow']),
};
export const shoppingTemplate = z.strictObject({
  ...appearance,
  groupBy: z.enum(['aisle', 'status', 'none']),
  icons: z.enum(['store', 'always', 'never']),
  quantity: z.enum(['before', 'after']),
  progress: z.boolean(),
  largeCheckboxes: z.boolean(),
});
const order = z.array(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/)).max(8);
const reference = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
const options = {
  summary: order.min(1).optional(),
  filterBy: reference.optional(),
  formats: z.record(reference, z.enum(['bullets', 'steps', 'chips'])).optional(),
};
export const recordsView = z.strictObject({ layout: appearance.layout.optional(), ...options });
export type RecordsView = z.infer<typeof recordsView>;

export function validView(view: RecordsView, fields: UserPluginManifest['fields']) {
  const field = (key: string) => fields.find((f) => f.key === key);
  const { summary, filterBy, formats } = view;
  if (
    summary &&
    (new Set(summary).size !== summary.length ||
      summary.some((k) => !field(k) || field(k)?.type === 'multiline') ||
      field(summary[0]!)?.optional)
  )
    return false;
  if (filterBy && field(filterBy)?.type !== 'text') return false;
  return Object.entries(formats ?? {}).every(([k, format]) => {
    const type = field(k)?.type;
    return format === 'chips' ? type === 'text' : type === 'multiline';
  });
}

export const viewGuide = [
  'summary (facultatif) active la vue rapide en dialogue au clic. Tableau de clés uniques hors multiline, titre obligatoire en premier, détail complet dans le dialogue.',
  'filterBy est la clé d’un champ text pour filtrer par catégorie. formats associe aux clés multiline "bullets" (liste à puces) ou "steps" (étapes numérotées), aux clés text "chips" (étiquettes séparées par virgules).',
  'Exemple avec trois champs existants : {"layout":"grid","summary":["titre","categorie"],"filterBy":"categorie","formats":{"notes":"steps"}}.',
].join(' ');

export const recordsTemplate = z.strictObject({
  ...appearance,
  ...options,
  fields: order.min(1),
  actions: order,
  showDescription: z.boolean(),
});
export type ShoppingTemplate = z.infer<typeof shoppingTemplate>;
export type RecordsTemplate = z.infer<typeof recordsTemplate>;
export type PluginTemplate = ShoppingTemplate | RecordsTemplate;

const defaults = { density: 'normal', textSize: 'normal', accent: 'default' } as const;
export const defaultShoppingTemplate: ShoppingTemplate = {
  layout: 'list',
  ...defaults,
  groupBy: 'aisle',
  icons: 'store',
  quantity: 'after',
  progress: true,
  largeCheckboxes: false,
};
export function defaultRecordsTemplate(manifest: UserPluginManifest): RecordsTemplate {
  return {
    layout: 'cards',
    ...defaults,
    fields: manifest.fields.map((f) => f.key),
    actions: manifest.actions.map((a) => a.key),
    showDescription: true,
    ...manifest.view,
  };
}

export function matchesManifest(template: RecordsTemplate, manifest: UserPluginManifest) {
  return (
    validView(template, manifest.fields) &&
    (['fields', 'actions'] as const).every((group) => {
      const keys = template[group];
      return (
        keys.length === manifest[group].length &&
        manifest[group].every((item) => keys.includes(item.key))
      );
    })
  );
}

export function parsePluginTemplate(
  value: unknown,
  manifest?: UserPluginManifest,
): PluginTemplate | null {
  if (!manifest) return shoppingTemplate.safeParse(value).data ?? null;
  const parsed = recordsTemplate.safeParse(value);
  return parsed.success && matchesManifest(parsed.data, manifest) ? parsed.data : null;
}

export function templateGuide(template: PluginTemplate) {
  return [
    'Choisis list, cards ou grid pour layout, compact, normal ou airy pour density et normal ou large pour textSize.',
    'Pour accent, utilise default, blue, green, purple, pink ou yellow.',
    'fields' in template
      ? 'fields et actions contiennent chacune toutes leurs clés une seule fois. Le premier champ sert de titre. showDescription est un booléen. ' +
        viewGuide
      : 'Pour groupBy, utilise aisle (rayon), status (à prendre puis panier) ou none. Pour icons, choisis store (en magasin), always ou never. Pour quantity, choisis before ou after. progress et largeCheckboxes sont des booléens.',
  ].join(' ');
}

export function readPluginTemplate(text: string, manifest?: UserPluginManifest) {
  try {
    return parsePluginTemplate(JSON.parse(text), manifest);
  } catch {
    return null;
  }
}
