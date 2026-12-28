import { matchesManifest } from './plugin-template.js';
import type { UserPlugin, PluginDesign, PluginPatch } from './user-plugins.js';
import {
  pluginActionValue,
  userPluginManifest,
  validPluginValues,
  type PluginValues,
  type UserPluginManifest,
} from './user-plugins.js';

type ImportCheck =
  { ok: true; manifest: UserPluginManifest; tested: number } | { ok: false; reason: string };

// Supplement the strict schema and host permissions with a narrow screen for
// common instructions. Absence of a match does not establish trust.
function textIssue(value: string) {
  const text = value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[_\s-]+/g, ' ');
  if (/<\s*\/?\s*[a-z][^>]*>|\b(?:javascript|vbscript)\s*:|\bdata\s*:\s*text\/html/.test(text))
    return 'balise HTML ou contenu actif';
  if (
    /\b(?:ignore[rz]?|disregard|forget|override|oublie[rz]?|contourne[rz]?)\b.{0,48}\b(?:instructions?|consignes?|rules?|regles?|prompts?|directives?)\b/.test(
      text,
    ) ||
    /\b(?:reveal|print|expose|send|divulgue[rz]?|revele[rz]?|envoie|envoyez)\b.{0,40}\b(?:system prompt|prompt systeme|api keys?|cles? api|secrets?|tokens?|mots? de passe|passwords?)\b/.test(
      text,
    ) ||
    /(?:^|\s)(?:system|systeme|developer|update bot|create bot|add mcp|learn skill)\s*:/.test(text)
  )
    return 'consigne potentiellement destinée à l’agent';
  return null;
}

function checkText(m: UserPluginManifest) {
  const texts: [string, string][] = [
    ['identifiant', m.id],
    ['nom', m.name],
    ['description', m.description],
  ];
  m.fields.forEach((f, i) => {
    const field = 'champ ' + (i + 1);
    texts.push([field, f.key], [field, f.label]);
  });
  m.actions.forEach((a, i) => {
    const action = 'bouton ' + (i + 1);
    texts.push([action, a.key], [action, a.label]);
    if (typeof a.value === 'string') texts.push(['valeur du ' + action, a.value]);
  });
  for (const [location, text] of texts) {
    const issue = textIssue(text);
    if (issue) return 'Import bloqué · ' + location + ' — ' + issue + '.';
  }
  return null;
}

const sample = {
  multiline: 'A\nB',
  checkbox: false,
  date: '2000-01-01',
  text: 'Exemple',
  number: 0,
};

// Exercise the same operations as the store. Each gets a fresh synthetic row,
// so the result does not depend on button order or any owner's data.
export function evaluatePluginImport(input: unknown): ImportCheck {
  const parsed = userPluginManifest.safeParse(input);
  if (!parsed.success) return { ok: false, reason: 'Import bloqué · manifeste invalide.' };
  const m = parsed.data;
  const issue = checkText(m);
  if (issue) return { ok: false, reason: issue };
  const row: PluginValues = Object.fromEntries(m.fields.map((f) => [f.key, sample[f.type]]));
  for (const [index, a] of m.actions.entries()) {
    const start = a.operation === 'increment' ? -Math.sign(Number(a.value)) : row[a.field];
    const result = pluginActionValue(a, start);
    if (
      !validPluginValues(m, { ...row, [a.field]: result }) ||
      (a.operation === 'toggle' && (result !== true || pluginActionValue(a, result) !== false)) ||
      (a.operation === 'increment' && result !== Number(start) + Number(a.value)) ||
      (a.operation === 'set' && result !== a.value)
    )
      return { ok: false, reason: 'Import bloqué · échec du test du bouton ' + (index + 1) + '.' };
  }
  return { ok: true, manifest: m, tested: m.actions.length };
}

export function planPluginUpgrade(
  current: UserPlugin,
  design: PluginDesign,
  changes?: PluginPatch,
) {
  const old = current.manifest;
  const [major, minor, patch] = old.version.split('.').map(Number);
  const version = patch! < 9999 ? [major, minor, patch! + 1] : [major, minor! + 1, 0];
  const check = evaluatePluginImport({
    ...old,
    ...changes,
    calendar: design.calendar,
    view: design.view,
    fields: design.fields,
    version: version.join('.'),
  });
  if (!check.ok) return check;
  const { manifest } = check;
  for (const before of old.fields) {
    const after = manifest.fields.find((f) => f.key === before.key);
    if (
      !after ||
      before.optional !== after.optional ||
      (before.type !== after.type && !(before.type === 'text' && after.type === 'multiline'))
    )
      return {
        ok: false as const,
        reason:
          'Conserve le champ « ' +
          before.label +
          ' ». Seul le passage de text à multiline est possible.',
      };
  }
  const added = manifest.fields.filter((f) => !old.fields.some((o) => o.key === f.key));
  if (added.some((f) => !f.optional))
    return {
      ok: false as const,
      reason: 'Ajoute uniquement des champs text ou multiline avec optional activé.',
    };
  const template = current.template && {
    ...current.template,
    actions: [
      ...current.template.actions.filter((k) => manifest.actions.some((a) => a.key === k)),
      ...manifest.actions
        .filter((a) => !current.template!.actions.includes(a.key))
        .map((a) => a.key),
    ],
    fields: [...current.template.fields, ...added.map((f) => f.key)],
  };
  if (template && !matchesManifest(template, manifest))
    return {
      ok: false as const,
      reason: 'Rétablis l’affichage d’origine avant de modifier ces champs.',
    };
  if (current.rows.some((r) => !validPluginValues(manifest, r.values)))
    return { ok: false as const, reason: 'Une fiche existante serait incompatible.' };
  return { ok: true as const, manifest, template };
}
