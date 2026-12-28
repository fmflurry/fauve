import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  calendarIds,
  userPluginState,
  userPluginManifest,
  evaluatePluginImport,
  matchesManifest,
  pluginActionValue,
  pluginValuesError,
  planPluginUpgrade,
  type PluginCommand,
  type UserPlugin,
} from '@fauve/shared';

export type UserPlugins = ReturnType<typeof createUserPlugins>;
/** Who asks for a plugin. A task relayed by another golem gives only what the owner granted. */
export type PluginReader = { readonly botId: string; readonly relayed?: boolean };

/** `leads` names the companion: it presents every plugin of the owner, so it needs no grant. */
export function createUserPlugins(
  db: DatabaseSync,
  transaction: (run: () => void) => void,
  leads: (botId: string) => boolean = () => false,
) {
  db.exec('CREATE TABLE IF NOT EXISTS user_plugins(id TEXT PRIMARY KEY, state TEXT NOT NULL)');
  const get = db.prepare('SELECT state FROM user_plugins WHERE id=?');
  const all = db.prepare('SELECT state FROM user_plugins ORDER BY id');
  const directory = db.prepare(`
    SELECT p.id, json_extract(p.state, '$.manifest.name') AS name, grant.value AS bot
    FROM user_plugins p, json_each(p.state, '$.grants') AS grant
    WHERE json_extract(p.state, '$.enabled') = 1 ORDER BY p.id, grant.key`);
  const grants =
    "FROM user_plugins WHERE json_extract(state,'$.enabled')=1 AND (?2=1 OR EXISTS(SELECT 1 FROM json_each(state,'$.grants') WHERE value=?1))";
  const allowed = db.prepare('SELECT state ' + grants);
  const catalog = db.prepare(
    "SELECT id,json_extract(state,'$.manifest.name') AS name,json_extract(state,'$.manifest.description') AS description " +
      grants,
  );
  // Calendar refreshes only need installation metadata, even on a large local collection.
  const calendars = db.prepare(`
    SELECT json_extract(state, '$.calendarIds') AS ids FROM user_plugins
    WHERE id=? AND json_extract(state, '$.revision')=?
    AND json_extract(state, '$.enabled')=1 AND json_type(state, '$.manifest.calendar')='object'`);
  const definitions = db.prepare(
    "SELECT json_extract(state,'$.manifest') AS manifest,json_extract(state,'$.revision') AS revision,json_extract(state,'$.enabled') AS enabled,json_array_length(state,'$.rows') AS total FROM user_plugins ORDER BY id",
  );
  const count = db.prepare('SELECT COUNT(*) AS n FROM user_plugins');
  const save = db.prepare('INSERT OR REPLACE INTO user_plugins(id,state) VALUES(?,?)');
  const remove = db.prepare('DELETE FROM user_plugins WHERE id=?');
  const listeners = new Set<(id: string) => void>();
  const decode = (v: unknown) => userPluginState.parse(JSON.parse(String(v)));
  function read(id: string) {
    const row = get.get(id);
    return row ? decode(row.state) : null;
  }
  function list() {
    return all.all().map((row) => decode(row.state));
  }
  const presents = ({ botId, relayed }: PluginReader) => relayed !== true && leads(botId);
  const reads = (reader: PluginReader) => [reader.botId, presents(reader) ? 1 : 0] as const;
  const mayUse = (p: UserPlugin, reader: PluginReader) =>
    p.enabled && (presents(reader) || p.grants.includes(reader.botId));
  function apply(cmd: PluginCommand, reader?: PluginReader): string | null {
    const id = cmd.type === 'install' ? cmd.manifest.id : cmd.pluginId;
    const current = read(id);
    if (
      reader !== undefined &&
      (!current ||
        !mayUse(current, reader) ||
        !['add', 'edit', 'action', 'remove'].includes(cmd.type))
    )
      return 'Accès refusé.';
    if (cmd.type === 'install') {
      const check = evaluatePluginImport(cmd.manifest);
      if (!check.ok) return check.reason;
      if (current) return 'Ce plugin est déjà installé.';
      if (Number(count.get()?.n) >= 20) return 'Limite de 20 plugins atteinte.';
      save.run(
        id,
        JSON.stringify({
          manifest: check.manifest,
          revision: randomUUID(),
          enabled: true,
          grants: [],
          rows: [],
        }),
      );
      return null;
    }
    if (!current || current.revision !== cmd.revision)
      return 'Le plugin a changé. Recharge les données.';
    if (cmd.type === 'uninstall') {
      remove.run(id);
      return null;
    }
    if (cmd.type === 'calendars') {
      if (!current.manifest.calendar || !current.enabled) return 'Agenda indisponible.';
      current.calendarIds = cmd.ids;
    } else if (cmd.type === 'upgrade' || cmd.type === 'patch') {
      const plan =
        cmd.type === 'upgrade'
          ? planPluginUpgrade(current, cmd.design)
          : planPluginUpgrade(current, { ...current.manifest, ...cmd.patch }, cmd.patch);
      if (!plan.ok) return plan.reason;
      current.manifest = plan.manifest;
      if (!current.manifest.calendar) delete current.calendarIds;
      if (cmd.type === 'upgrade' && cmd.resetTemplate) delete current.template;
      else if (plan.template) current.template = plan.template;
    } else if (cmd.type === 'enable') current.enabled = cmd.enabled;
    else if (cmd.type === 'template') {
      if (!cmd.template) delete current.template;
      else if (!matchesManifest(cmd.template, current.manifest))
        return 'Conserve chaque champ et chaque action une seule fois.';
      else current.template = cmd.template;
    } else if (cmd.type === 'grant') {
      current.grants = current.grants.filter((g) => g !== cmd.botId);
      if (cmd.allow) current.grants.push(cmd.botId);
    } else {
      if (!current.enabled) return 'Ce plugin est désactivé.';
      if (cmd.type === 'add') {
        if (current.rows.length >= 100) return 'Limite de 100 entrées atteinte.';
        const issue = pluginValuesError(current.manifest, cmd.values);
        if (issue) return issue;
        current.rows.push({ id: randomUUID(), values: cmd.values });
      } else {
        const row = current.rows.find((r) => r.id === cmd.rowId);
        if (!row) return 'Entrée introuvable.';
        if (cmd.type === 'remove') current.rows = current.rows.filter((r) => r !== row);
        else if (cmd.type === 'edit') row.values = { ...row.values, ...cmd.values };
        else {
          const action = current.manifest.actions.find((a) => a.key === cmd.action);
          if (!action) return 'Action inconnue.';
          row.values[action.field] = pluginActionValue(action, row.values[action.field]);
        }
        const issue = pluginValuesError(current.manifest, row.values);
        if (issue) return issue;
      }
    }
    current.revision = randomUUID();
    if (!userPluginState.safeParse(current).success) return 'Limite du plugin atteinte.';
    save.run(id, JSON.stringify(current));
    return null;
  }
  function change(cmd: PluginCommand, reader?: PluginReader) {
    let error: string | null = null;
    transaction(() => {
      error = apply(cmd, reader);
    });
    if (!error)
      for (const tell of listeners) tell(cmd.type === 'install' ? cmd.manifest.id : cmd.pluginId);
    return error as string | null;
  }
  return {
    list,
    read,
    change,
    mayUse,
    hasAccess: (reader: PluginReader) => !!catalog.get(...reads(reader)),
    calendarSelection(id: string, revision: string) {
      const row = calendars.get(id, revision);
      return row ? calendarIds.parse(JSON.parse(String(row.ids ?? '[]'))) : null;
    },
    definitions: () =>
      definitions.all().map((row) => ({
        manifest: userPluginManifest.parse(JSON.parse(String(row.manifest))),
        revision: String(row.revision),
        enabled: !!row.enabled,
        count: Number(row.total),
      })),
    catalogForBot: (reader: PluginReader) =>
      catalog.all(...reads(reader)).map(({ id, name, description }) => ({
        id,
        name,
        description: String(description).slice(0, 60),
      })),
    directory: () =>
      directory.all().map(({ id, name, bot }) => ({
        id: String(id),
        name: String(name),
        bot: String(bot),
      })),
    forBot: (reader: PluginReader) => allowed.all(...reads(reader)).map((row) => decode(row.state)),
    watch(tell: (id: string) => void) {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
  };
}
