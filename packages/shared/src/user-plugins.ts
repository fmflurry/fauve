import { calendarIds } from './plugin-calendar.js';
import {
  matchesManifest,
  recordsTemplate,
  recordsView,
  validView,
  viewGuide,
} from './plugin-template.js';
import { z } from 'zod';
import { isVisibleLine, isVisibleText } from './hidden-text.js';

const key = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,31}$/)
  .refine((k) => !Object.hasOwn(Object.prototype, k) && k !== 'prototype');
const label = (max: number) => z.string().trim().min(1).max(max).refine(isVisibleLine);
const short = (s: string) => !/[\r\n\t]/.test(s) && isVisibleText(s);
export const pluginTextLimit = 8000;
const longText = z
  .string()
  .max(pluginTextLimit)
  .refine(isVisibleText)
  .transform((s) => s.replace(/\r\n?/g, '\n').trim());
const shortText = z.string().trim().min(1).max(180).refine(short);
const field = z
  .strictObject({
    key,
    label: z.string().trim().min(1).max(48).refine(short),
    type: z.enum(['text', 'multiline', 'number', 'checkbox', 'date']),
    optional: z.literal(true).optional(),
  })
  .refine((f) => !f.optional || f.type === 'text' || f.type === 'multiline');
const value = z.union([shortText, z.number().min(-1e9).max(1e9), z.boolean()]);
const action = z.strictObject({
  key,
  label: label(48),
  field: key,
  operation: z.enum(['toggle', 'increment', 'set']),
  value: value.optional(),
});
const pluginId = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,39}$/)
  .refine((id) => !['shopping', 'shopping-list', 'catalog'].includes(id));
function valid(type: string, v: unknown) {
  switch (type) {
    case 'text':
      return typeof v === 'string' && v.length <= 180 && short(v);
    case 'multiline':
      return (
        typeof v === 'string' &&
        v.length <= pluginTextLimit &&
        v.split('\n').length <= 128 &&
        isVisibleText(v)
      );
    case 'number':
      return typeof v === 'number' && Math.abs(v) <= 1e9;
    case 'checkbox':
      return typeof v === 'boolean';
    case 'date':
      return z.iso.date().safeParse(v).success;
    default:
      return false;
  }
}
export const pluginDesign = z.strictObject({
  fields: z.array(field).min(1).max(8),
  view: recordsView.optional(),
  calendar: z.strictObject({ title: key, date: key }).optional(),
});
export type PluginDesign = z.infer<typeof pluginDesign>;
export const userPluginManifest = z
  .strictObject({
    format: z.literal(1),
    id: pluginId,
    version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
    name: label(60),
    description: label(240),
    ...pluginDesign.shape,
    actions: z.array(action).max(8),
  })
  .superRefine((m, ctx) => {
    if (
      m.calendar &&
      (!m.fields.some((f) => f.key === m.calendar?.title && f.type === 'text' && !f.optional) ||
        !m.fields.some((f) => f.key === m.calendar?.date && f.type === 'date'))
    )
      ctx.addIssue({
        code: 'custom',
        path: ['calendar'],
        message: 'Choisis un titre texte obligatoire et une date.',
      });
    if (m.fields.every((f) => f.optional) || (m.view && !validView(m.view, m.fields)))
      ctx.addIssue({
        code: 'custom',
        path: ['view'],
        message: 'Vérifie le titre, le filtre et les formats des champs.',
      });
    for (const group of [m.fields, m.actions]) {
      if (new Set(group.map((x) => x.key)).size !== group.length)
        ctx.addIssue({ code: 'custom', message: 'Les identifiants doivent être uniques.' });
    }
    for (const a of m.actions) {
      const f = m.fields.find((f) => f.key === a.field);
      if (
        !f ||
        !(a.operation === 'toggle'
          ? f.type === 'checkbox' && a.value === undefined
          : a.operation === 'increment'
            ? f.type === 'number' && typeof a.value === 'number'
            : valid(f.type, a.value))
      )
        ctx.addIssue({ code: 'custom', message: 'Action incompatible avec le champ ' + a.field });
    }
  });
export type UserPluginManifest = z.infer<typeof userPluginManifest>;
const values = z.record(key, z.union([longText, z.number().min(-1e9).max(1e9), z.boolean()]));
const rowId = z.uuid();
const revision = z.uuid();
const target = { pluginId, revision };
const row = { ...target, rowId };
export const pluginMutation = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('add'), ...target, values }),
  z.strictObject({ type: z.literal('edit'), ...row, values }),
  z.strictObject({ type: z.literal('remove'), ...row }),
  z.strictObject({ type: z.literal('action'), ...row, action: key }),
]);
export const pluginPatch = pluginDesign
  .partial()
  .extend({
    name: label(60).optional(),
    description: label(240).optional(),
    actions: z.array(action).max(8).optional(),
  })
  .refine((p) => Object.keys(p).length > 0);
export type PluginPatch = z.infer<typeof pluginPatch>;
export const pluginCommand = z.union([
  pluginMutation,
  z.strictObject({ type: z.literal('install'), manifest: userPluginManifest }),
  z.strictObject({
    type: z.literal('upgrade'),
    ...target,
    design: pluginDesign,
    resetTemplate: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal('patch'), ...target, patch: pluginPatch }),
  z.strictObject({ type: z.literal('calendars'), ...target, ids: calendarIds }),
  z.strictObject({ type: z.literal('enable'), ...target, enabled: z.boolean() }),
  z.strictObject({ type: z.literal('grant'), ...target, botId: label(100), allow: z.boolean() }),
  z.strictObject({ type: z.literal('template'), ...target, template: recordsTemplate.nullable() }),
  z.strictObject({ type: z.literal('uninstall'), ...target }),
]);
export const pluginPublication = z.strictObject(target);
export const userPluginState = z
  .strictObject({
    manifest: userPluginManifest,
    template: recordsTemplate.optional(),
    calendarIds: calendarIds.optional(),
    revision,
    enabled: z.boolean(),
    grants: z.array(label(100)).max(100),
    rows: z.array(z.strictObject({ id: rowId, values })).max(100),
  })
  .refine((p) => !p.template || matchesManifest(p.template, p.manifest));
export type UserPlugin = z.infer<typeof userPluginState>;
export type PluginCommand = z.infer<typeof pluginCommand>;
export type PluginValues = z.infer<typeof values>;
export function pluginActionValue(
  action: UserPluginManifest['actions'][number],
  old: PluginValues[string] | undefined,
) {
  return action.operation === 'toggle'
    ? !old
    : action.operation === 'increment'
      ? Number(old) + Number(action.value)
      : action.value!;
}
export function pluginValuesError(m: UserPluginManifest, data: PluginValues) {
  if (Object.keys(data).some((k) => !m.fields.some((f) => f.key === k))) return 'Champ inconnu.';
  for (const f of m.fields) {
    const v = data[f.key];
    if (f.optional && (v === undefined || v === '')) continue;
    if (v === '' || !valid(f.type, v)) {
      const rule =
        f.type === 'multiline'
          ? 'texte de 1 à 8 000 caractères et 128 lignes maximum'
          : f.type === 'text'
            ? 'une ligne de 1 à 180 caractères'
            : f.type;
      return 'Champ « ' + f.label + ' » incorrect · ' + rule + '.';
    }
  }
  if (JSON.stringify(data).length > 16000) return 'La fiche dépasse 16 000 caractères JSON.';
  return null;
}
export function validPluginValues(m: UserPluginManifest, data: PluginValues) {
  return !pluginValuesError(m, data);
}
export function readPluginManifest(text: string) {
  try {
    return userPluginManifest.safeParse(JSON.parse(text));
  } catch {
    return userPluginManifest.safeParse(null);
  }
}
export const pluginSample: UserPluginManifest = {
  format: 1,
  id: 'bibliotheque',
  version: '1.0.0',
  name: 'Bibliothèque',
  description: 'Suivre mes lectures et marquer les livres terminés.',
  fields: [
    { key: 'titre', label: 'Titre', type: 'text' },
    { key: 'lu', label: 'Lu', type: 'checkbox' },
  ],
  actions: [
    { key: 'terminer', label: 'Marquer comme lu', field: 'lu', operation: 'set', value: true },
  ],
};
export const pluginAuthorGuide = [
  'Crée un plugin Fauve au format JSON strict. Réponds uniquement avec le manifeste. Aucun code, lien externe, secret ou donnée personnelle.',
  'Respecte cet exemple et remplace son contenu. id unique de 2 à 40 caractères, lettres minuscules ASCII, chiffres et tirets, commence par une lettre. version x.y.z. name 60 caractères, description 240.',
  'Déclare 1 à 8 champs de type text (180 caractères, une ligne), multiline (8 000 caractères, 128 lignes), number, date (AAAA-MM-JJ) ou checkbox. Les clés uniques commencent par une lettre minuscule ASCII, puis lettres minuscules, chiffres ou _, maximum 32 caractères. Labels de 48 caractères maximum.',
  'Seuls text et multiline peuvent avoir optional:true. Prévois un titre obligatoire. Pour les listes et instructions utilise multiline, une ligne par élément. Les valeurs texte et libellés de champs acceptent les emojis.',
  'Ajoute au manifeste une propriété view pour personnaliser la consultation. layout vaut list, cards ou grid. ' +
    viewGuide,
  'Pour un agenda avec vue mensuelle et connexion facultative à Calendrier Apple sur le Mac, ajoute au manifeste calendar avec les clés de deux champs obligatoires, par exemple {"title":"titre","date":"date"} (text et date). Les événements Apple sont distincts des fiches locales.',
  'Déclare actions (0 à 8). Chaque action vise un champ existant. toggle inverse une checkbox sans value. increment ajoute une value numérique à un nombre. set écrit une value du type du champ.',
  JSON.stringify(pluginSample, null, 2),
  'Mon besoin : ',
].join('\n');
