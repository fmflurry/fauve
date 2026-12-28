import { shoppingTemplate } from './plugin-template.js';
import { z } from 'zod';
import { isVisibleLine, stripHiddenText } from './hidden-text.js';

export const shoppingMax = 200;
export const shoppingReply = '🛒 Shopping List';
const line = z.string().overwrite(stripHiddenText).trim().min(1).max(120).refine(isVisibleLine);
const id = z.string().min(1).max(100);
const revision = z.number().int().nonnegative();
export const shoppingAisles = [
  'Fruits et légumes',
  'Produits frais',
  'Boucherie et poissonnerie',
  'Boulangerie',
  'Épicerie',
  'Boissons',
  'Surgelés',
  'Maison et hygiène',
  'Vêtements',
  'Animaux',
  'Autres articles',
] as const;
const aisle = z.enum(shoppingAisles);
export type ShoppingAisle = z.infer<typeof aisle>;
const item = z.strictObject({
  id,
  label: line,
  checked: z.boolean(),
  aisle: aisle.optional(),
  manualAisle: z.boolean().optional(),
});
export const shoppingListMax = 25;
const name = line.max(60);
const entries = z.array(item).max(shoppingMax);
const namedList = z.strictObject({ listId: id, name, items: entries });
const list = z.strictObject({
  // Defaults preserve the original single-list state and undo snapshot.
  listId: id.default('default'),
  name: name.default('Mes courses'),
  others: z
    .array(namedList)
    .max(shoppingListMax - 1)
    .default([]),
  agents: z.boolean().default(true),
  revision,
  enabled: z.boolean(),
  pinned: z.boolean(),
  items: entries,
  canUndo: z.boolean(),
  template: shoppingTemplate.optional(),
  sharedBotIds: z.array(id).optional(),
});
// The agent surface deliberately excludes activation, settings, finish and undo.
const agentTarget = { listId: id, revision };
const shoppingTools = {
  shopping_lists: z.strictObject({}),
  shopping_items: z.strictObject({ listId: id, offset: z.number().int().nonnegative().optional() }),
  shopping_create_list: z.strictObject({ name, revision }),
  shopping_select_list: z.strictObject(agentTarget),
  shopping_rename_list: z.strictObject({ ...agentTarget, name }),
  shopping_delete_list: z.strictObject(agentTarget),
  shopping_add_items: z.strictObject({
    ...agentTarget,
    labels: z.array(line).min(1).max(shoppingMax),
    aisles: z.array(aisle.nullable().catch(null)).max(shoppingMax).optional().catch(undefined),
  }),
  shopping_edit_item: z.strictObject({ ...agentTarget, id, label: line, aisle: aisle.optional() }),
  shopping_check_item: z.strictObject({ ...agentTarget, id, checked: z.boolean() }),
  shopping_remove_item: z.strictObject({ ...agentTarget, id }),
};
export type ShoppingTool = keyof typeof shoppingTools;
export const shoppingToolSchemas = Object.entries(shoppingTools).map(([name, schema]) => ({
  name: name as ShoppingTool,
  inputSchema: z.toJSONSchema(schema, { io: 'input', target: 'draft-7', unrepresentable: 'any' }),
}));
export function parseShoppingTool(name: ShoppingTool, args: unknown) {
  return shoppingTools[name].safeParse(args);
}
const change = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('create'), name, revision }),
  z.strictObject({ type: z.literal('select'), listId: id, revision }),
  z.strictObject({ type: z.literal('rename'), listId: id, name, revision }),
  z.strictObject({ type: z.literal('delete'), listId: id, revision }),
  z.strictObject({ type: z.literal('agents'), agents: z.boolean() }),
  z.strictObject({
    type: z.literal('add'),
    listId: id.optional(),
    labels: z.array(line).min(1).max(shoppingMax),
  }),
  z.strictObject({ type: z.literal('check'), listId: id.optional(), id, checked: z.boolean() }),
  z.strictObject({
    type: z.literal('edit'),
    listId: id.optional(),
    id,
    label: line,
    revision,
    aisle: aisle.optional(),
  }),
  z.strictObject({ type: z.literal('remove'), listId: id.optional(), id }),
  z.strictObject({ type: z.literal('finish'), revision }),
  z.strictObject({ type: z.literal('undo'), revision }),
  z.strictObject({ type: z.literal('enable'), enabled: z.boolean() }),
  z.strictObject({ type: z.literal('template'), revision, template: shoppingTemplate.nullable() }),
  z.strictObject({ type: z.literal('pin'), pinned: z.boolean() }),
]);

export type ShoppingList = z.infer<typeof list>;
export function shoppingLists({ listId, name, items, others }: ShoppingList) {
  return [{ listId, name, items }, ...others];
}
export type ShoppingItem = z.infer<typeof item>;
export function needsShoppingAisle(item: Pick<ShoppingItem, 'aisle' | 'manualAisle'>) {
  return !item.aisle || (item.aisle === 'Autres articles' && !item.manualAisle);
}
export type ShoppingChange = z.infer<typeof change>;
export const parseShoppingList = (value: unknown) => list.safeParse(value);
export const parseShoppingChange = (value: unknown) => change.safeParse(value);

export function shoppingLabels(text: string): string[] {
  return text
    .split(/(?:,(?!\d)|[;\n]|\s+(?:et|and)\s+)/i)
    .map((part) =>
      part
        .trim()
        .replace(/^[-•]\s+/, '')
        .replace(/^(?:du |de la |de l['’]|des )/i, '')
        .trim(),
    )
    .filter(Boolean);
}

const aisleIcons: Record<ShoppingAisle, string> = {
  'Fruits et légumes': '🍎',
  'Produits frais': '🥛',
  'Boucherie et poissonnerie': '🥩',
  Boulangerie: '🥖',
  Épicerie: '🛒',
  Boissons: '🥤',
  Surgelés: '❄️',
  'Maison et hygiène': '🧼',
  Vêtements: '👕',
  Animaux: '🐾',
  'Autres articles': '🛍️',
};
export function shoppingArticle(label: string, category?: ShoppingAisle) {
  const amount =
    /^(\d+(?:[.,]\d+)?|une?|deux|trois|quatre|cinq|six)\s*(kg|g|l|ml|cl|litres?|kilos?|x|×)?\s+(?:de |d[’'])?(.+)$/i.exec(
      label,
    );
  const name = amount?.[3] ?? label;
  const numbers: Record<string, string> = {
    un: '1',
    une: '1',
    deux: '2',
    trois: '3',
    quatre: '4',
    cinq: '5',
    six: '6',
  };
  const value = amount?.[1] ?? '';
  const n = numbers[value.toLowerCase()] ?? value;
  const unit = amount?.[2];
  return {
    name: name.charAt(0).toUpperCase() + name.slice(1),
    quantity: !amount ? '' : unit && !/^[x×]$/i.test(unit) ? n + ' ' + unit : '× ' + n,
    aisle: category,
    icon: aisleIcons[category ?? 'Autres articles'],
  };
}

type ShoppingIntent =
  { type: 'show' } | { type: 'add'; labels: string[] } | { type: 'prepare'; revision?: number };

// Keep spoken command words out of product names without changing manual list entry.
function additionLabels(text: string): string[] | null {
  const products = text
    .replace(
      /(?:^|[,;\n]\s*|\s+(?:et|puis)\s+)(?:(?:rajoute|ajoute|mets)\s+(?:aussi\s+)?|aussi\s+)/gi,
      ';',
    )
    .replace(/,?\s+(?:s['’]il (?:te|vous) pla[iî]t|stp|merci|c['’]est tout)$/i, '');
  // Leave conditions, negations and mixed operations for the agent.
  if (
    /\b(?:si|sauf|pas|retire|enlève|supprime|remplace|coche|décoche|vérifie|de quoi|les ingrédients|tout ce qu['’]il faut|except|unless|if|remove|instead)\b|[!?]/i.test(
      products,
    )
  )
    return null;
  return shoppingLabels(products);
}

// Leave unqualified “add” requests to the golem, which has the conversation context.
export function shoppingIntent(text: string): ShoppingIntent | null {
  const words = text
    .trim()
    .replace(/[.!?]+$/, '')
    .trim();
  const prepare = /^Prépare mon panier de courses \(liste n°(\d+)\)$/i.exec(words);
  if (prepare) return { type: 'prepare', revision: Number(prepare[1]) };
  if (
    /^(?:fais(?:-moi)? (?:les|mes) courses|prépare (?:le|mon) panier (?:de courses|pour les courses)|do my shopping)$/i.test(
      words,
    )
  )
    return { type: 'prepare' };
  if (
    /^(?:\/courses|\/shopping|(?:montre(?:-moi)? |affiche )?(?:(?:ma|la) )?liste (?:des? )?courses?|shopping list)$/i.test(
      words,
    )
  )
    return { type: 'show' };
  const command =
    /^(?:\/(?:courses|shopping)\s+|(?:courses|liste (?:des? )?courses?|shopping list)\s*:\s*)([\s\S]+)$/i.exec(
      words,
    );
  if (command) {
    const labels = words.startsWith('/')
      ? shoppingLabels(command[1]!)
      : additionLabels(command[1]!);
    return labels ? { type: 'add', labels } : null;
  }
  // Dictation also produces first-person statements. Require an explicit list
  // and leave questions to the golem.
  if (/^(?:je rajoute|j['’]ajoute) /i.test(words) && text.includes('?')) return null;
  const explicit =
    /^(?:à|sur|dans) (?:ma|la) liste (?:des? )?courses?(?:\s*[:,]\s*|\s+)(?:ajoute|mets|rajoute)\s+(.+)$/i.exec(
      words,
    ) ??
    /^(?:ajoute|mets|rajoute)\s+(?:à|sur|dans)\s+(?:ma|la) liste (?:des? )?courses?(?:\s*[:,]\s*|\s+)([\s\S]+)$/i.exec(
      words,
    ) ??
    /^(?:ajoute|mets|rajoute|je rajoute|j['’]ajoute) (.+?) (?:à|sur|dans) (?:ma|la) liste (?:des? )?courses?$/i.exec(
      words,
    ) ??
    /^add (.+) to (?:my |the )?shopping list$/i.exec(words);
  if (!explicit) return null;
  const labels = additionLabels(explicit[1]!);
  return labels ? { type: 'add', labels } : null;
}
