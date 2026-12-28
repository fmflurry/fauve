import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  parseShoppingList,
  needsShoppingAisle,
  type ShoppingAisle,
  shoppingMax,
  shoppingLists,
  shoppingListMax,
  type ShoppingList,
  type ShoppingChange,
} from '@fauve/shared';

import {
  ShoppingModelError,
  type ShoppingClassifier,
  type ShoppingClassification,
} from './shopping-ollama.js';

type Classification = { revision: number; aisles: (ShoppingAisle | null | undefined)[] };
type WriteOptions = {
  messageId?: string;
  request?: string;
  signal?: AbortSignal;
  authorized: () => boolean;
  aisles?: (ShoppingAisle | null)[];
};
export type ShoppingStore = ReturnType<typeof createShoppingStore>;

export function createShoppingStore(db: DatabaseSync, transaction: (run: () => void) => void) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS shopping_list (
      id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL, undo TEXT
    );
    CREATE TABLE IF NOT EXISTS shopping_additions (
      message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE
    );
  `);
  if (
    !db
      .prepare('PRAGMA table_info(shopping_additions)')
      .all()
      .some((row) => row.name === 'list_id')
  ) {
    db.exec('ALTER TABLE shopping_additions ADD COLUMN list_id TEXT');
  }
  const select = db.prepare('SELECT state, undo FROM shopping_list WHERE id=1');
  const save = db.prepare('INSERT OR REPLACE INTO shopping_list(id,state,undo) VALUES(1,?,?)');
  const applied = db.prepare('SELECT list_id FROM shopping_additions WHERE message_id=?');
  const record = db.prepare('INSERT INTO shopping_additions(message_id,list_id) VALUES(?,?)');
  const shared = db.prepare('SELECT DISTINCT bot_id FROM member_golems');
  const listeners = new Set<() => void>();
  function read(): ShoppingList {
    const row = select.get();
    if (!row)
      return {
        listId: 'default',
        name: 'Mes courses',
        others: [],
        agents: true,
        enabled: true,
        pinned: true,
        revision: 0,
        items: [],
        canUndo: false,
      };
    const parsed = parseShoppingList(JSON.parse(String(row.state)));
    if (!parsed.success) throw new Error('Invalid stored shopping list');
    return parsed.data;
  }

  let classify: ShoppingClassifier | undefined;
  let report: ((reason: string) => void) | undefined;
  const lifetime = new AbortController();

  // All external additions go through this path. Never hold the SQLite
  // transaction open during inference or persist an intermediate list.
  async function change(
    command: ShoppingChange,
    options: WriteOptions,
  ): Promise<ShoppingList | string> {
    const { messageId, request, signal, authorized } = options;
    if (signal?.aborted || lifetime.signal.aborted || !authorized()) return 'Modification annulée.';
    if (command.type !== 'add') return update(command, messageId);
    const list = read();
    if (messageId && applied.get(messageId)) return list;
    if (!list.enabled || !list.agents) return update(command, messageId);
    const target = shoppingLists(list).find(
      (entry) => entry.listId === (command.listId ?? list.listId),
    );
    if (!target || target.items.length + command.labels.length > shoppingMax)
      return update(command, messageId);

    const revision = list.revision;
    // The golem may already have classified the labels while extracting them.
    // Never apply positional hints to a batch with a different length.
    if (options.aisles?.length === command.labels.length)
      return update(command, messageId, { revision, aisles: options.aisles });
    if (!classify) return update(command, messageId);

    const input: ShoppingClassification = {
      request,
      current: target.items
        .filter((item) => !needsShoppingAisle(item))
        .slice(-20)
        .map(({ label, aisle }) => ({ label, aisle: aisle! })),
      add: Object.fromEntries(command.labels.map((label, i) => ['p' + i, label])),
    };
    let result: Awaited<ReturnType<ShoppingClassifier>>;
    const deadline = AbortSignal.timeout(5000);
    const stop = AbortSignal.any([lifetime.signal, deadline, ...(signal ? [signal] : [])]);
    try {
      result = await classify(input, stop);
      stop.throwIfAborted();
    } catch (error) {
      if (lifetime.signal.aborted || signal?.aborted) return 'Modification annulée.';
      // Never log a request, model response, or raw exception (may contain labels).
      report?.(
        deadline.aborted
          ? 'timeout'
          : error instanceof ShoppingModelError
            ? error.message
            : 'request failed',
      );
      result = {};
    }
    if (lifetime.signal.aborted || signal?.aborted || !authorized()) return 'Modification annulée.';
    if ('clarify' in result)
      return (
        'Je n’ai rien ajouté. Peux-tu préciser ce que tu voulais dire par « ' +
        result.clarify +
        ' » ?'
      );
    return update(command, messageId, {
      revision,
      aisles: command.labels.map((_, i) => result['p' + i]),
    });
  }

  function update(
    change: ShoppingChange,
    messageId?: string,
    classification?: Classification,
  ): ShoppingList | string {
    const result: { value: ShoppingList | string } = { value: 'La liste est indisponible.' };
    let wrote = false;
    transaction(() => {
      const current = read();
      result.value = apply(current, change, messageId, classification);
      wrote = typeof result.value !== 'string' && result.value !== current;
    });
    if (wrote) for (const tell of listeners) tell();
    return result.value;
  }
  function apply(
    current: ShoppingList,
    change: ShoppingChange,
    messageId?: string,
    classification?: Classification,
  ): ShoppingList | string {
    if (messageId && applied.get(messageId)) return current;
    if (!current.enabled && change.type !== 'enable')
      return 'Active Shopping List dans Settings → Plugins.';
    if (
      ('revision' in change && current.revision !== change.revision) ||
      (classification && classification.revision !== current.revision)
    )
      return 'La liste a changé. Vérifie-la avant de réessayer.';
    const lists = shoppingLists(current);
    const target = 'listId' in change && change.listId ? change.listId : current.listId;
    const found = lists.find((entry) => entry.listId === target);
    if (!found) return 'Liste introuvable.';
    if (
      'name' in change &&
      lists.some(
        (entry) =>
          (change.type === 'create' || entry.listId !== target) &&
          entry.name.toLowerCase() === change.name.toLowerCase(),
      )
    )
      return 'Ce nom de liste existe déjà.';
    if ('id' in change && !found.items.some((item) => item.id === change.id))
      return 'Cet article a déjà été retiré.';
    const next = { ...current, revision: current.revision + 1, canUndo: false };
    const replaceItems = (items: ShoppingList['items']) => {
      if (target === current.listId) next.items = items;
      else
        next.others = current.others.map((entry) =>
          entry === found ? { ...entry, items } : entry,
        );
    };
    switch (change.type) {
      case 'create':
        if (lists.length >= shoppingListMax) return 'Nombre maximal de listes atteint.';
        Object.assign(next, { listId: randomUUID(), name: change.name, items: [], others: lists });
        break;
      case 'select':
        if (target === current.listId) return current;
        Object.assign(next, found, { others: lists.filter((entry) => entry !== found) });
        break;
      case 'rename':
        if (target === current.listId) next.name = change.name;
        else
          next.others = current.others.map((entry) =>
            entry === found ? { ...entry, name: change.name } : entry,
          );
        break;
      case 'delete': {
        const [first, ...others] = lists.filter((entry) => entry !== found);
        Object.assign(next, first ?? { listId: randomUUID(), name: 'Mes courses', items: [] }, {
          others,
          canUndo: true,
        });
        break;
      }
      case 'template':
        if (change.template) next.template = change.template;
        else delete next.template;
        next.canUndo = current.canUndo;
        break;
      case 'agents':
        next.agents = change.agents;
        break;
      case 'add':
        if (found.items.length + change.labels.length > shoppingMax)
          return 'La liste est limitée à ' + shoppingMax + ' articles.';
        replaceItems(
          found.items.concat(
            change.labels.map((label, i) => {
              const aisle = classification?.aisles[i];
              return {
                id: randomUUID(),
                label,
                checked: false,
                ...(aisle && aisle !== 'Autres articles' ? { aisle } : {}),
              };
            }),
          ),
        );
        break;
      case 'check':
        replaceItems(
          found.items.map((item) =>
            item.id === change.id ? { ...item, checked: change.checked } : item,
          ),
        );
        break;
      case 'edit':
        replaceItems(
          found.items.map((item) => {
            if (item.id !== change.id) return item;
            if (change.aisle)
              return { ...item, label: change.label, aisle: change.aisle, manualAisle: true };
            if (item.label === change.label) return item;
            // A new product name shouldn't inherit the previous item's aisle.
            return { id: item.id, checked: item.checked, label: change.label };
          }),
        );
        break;
      case 'remove':
        replaceItems(found.items.filter((item) => item.id !== change.id));
        next.canUndo = true;
        break;
      case 'finish':
        next.items = current.items.filter((item) => !item.checked);
        if (next.items.length === current.items.length) return current;
        next.canUndo = true;
        break;
      case 'undo': {
        const undo = select.get()?.undo;
        if (!current.canUndo || typeof undo !== 'string')
          return 'Cette modification ne peut plus être annulée.';
        const prior = parseShoppingList(JSON.parse(undo));
        if (!prior.success) return 'Impossible de restaurer les articles.';
        Object.assign(next, {
          listId: prior.data.listId,
          name: prior.data.name,
          items: prior.data.items,
          others: prior.data.others,
        });
        break;
      }
      case 'enable':
        next.enabled = change.enabled;
        break;
      case 'pin':
        next.pinned = change.pinned;
        break;
    }

    const undo =
      change.type === 'template'
        ? (select.get()?.undo ?? null)
        : next.canUndo
          ? JSON.stringify(current)
          : null;
    save.run(JSON.stringify(next), undo);
    if (messageId) record.run(messageId, target);

    return next;
  }
  return {
    read,
    update,
    change,
    setClassifier(value?: ShoppingClassifier, log?: (reason: string) => void) {
      report = log;
      classify = value;
    },
    close() {
      lifetime.abort();
    },
    // A resumed turn may now have a different active list.
    additionListId(messageId: string) {
      const id = applied.get(messageId)?.list_id;
      return typeof id === 'string' ? id : undefined;
    },
    forOwner: (list: ShoppingList) => ({
      ...list,
      sharedBotIds: shared.all().map((row) => String(row.bot_id)),
    }),
    watch(tell: () => void) {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
  };
}
