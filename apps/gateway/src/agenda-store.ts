import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  localCalendar,
  defaultCategories,
  type AgendaAssignment,
  type AgendaDetails,
  type AgendaRule,
  type AgendaState,
  type CalendarEvent,
  type CalendarWrite,
  type UserPlugin,
} from '@fauve/shared';

export function wallDay(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function validTime(value: string) {
  const d = new Date(value);
  return wallDay(d) === value.slice(0, 10) && d.toTimeString().slice(0, 5) === value.slice(11);
}

export const ruleKey = (r: Pick<AgendaRule, 'calendarId' | 'id' | 'startMs'>) =>
  JSON.stringify([r.calendarId, r.id, r.startMs]);

export function createAgendaStore(db: DatabaseSync, transaction: (run: () => void) => void) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agenda_settings (singleton INTEGER PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS agenda_events (id TEXT PRIMARY KEY, start TEXT NOT NULL, end TEXT NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS agenda_start ON agenda_events(start);
    CREATE TABLE IF NOT EXISTS agenda_rules (event TEXT PRIMARY KEY, due INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS agenda_due ON agenda_rules(due);
    CREATE TABLE IF NOT EXISTS agenda_labels (event TEXT PRIMARY KEY, category TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS agenda_notified (
      event TEXT NOT NULL, slot TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(event, slot)
    );
    CREATE INDEX IF NOT EXISTS agenda_expires ON agenda_notified(expires);
  `);
  db.prepare('INSERT OR IGNORE INTO agenda_settings VALUES (1,?)').run(
    JSON.stringify({
      enabled: false,
      agents: false,
      revision: randomUUID(),
      ids: [],
      sources: [],
    }),
  );
  const settings = db.prepare('SELECT state FROM agenda_settings WHERE singleton=1');
  const read = (): AgendaState => ({
    categories: defaultCategories,
    ...JSON.parse(String(settings.get()!.state)),
    today: wallDay(new Date()),
  });
  const listeners = new Set<() => void>();
  const save = db.prepare('UPDATE agenda_settings SET state=? WHERE singleton=1');
  function change(patch: Partial<AgendaState>, mutate?: () => void) {
    transaction(() => {
      mutate?.();
      const { enabled, agents, ids, sources, categories } = { ...read(), ...patch };
      save.run(
        JSON.stringify({ enabled, agents, ids, sources, categories, revision: randomUUID() }),
      );
    });
    for (const tell of listeners) tell();
  }
  const getLabel = db.prepare('SELECT category FROM agenda_labels WHERE event=?');
  const setLabel = db.prepare('INSERT OR REPLACE INTO agenda_labels VALUES(?,?)');
  const dropLabel = db.prepare('DELETE FROM agenda_labels WHERE event=?');
  function label({ category, ...event }: AgendaAssignment) {
    if (category === 'auto') dropLabel.run(ruleKey(event));
    else setLabel.run(ruleKey(event), category);
  }
  const receipt = db.prepare('INSERT OR IGNORE INTO agenda_notified VALUES(?,?,?)');
  const prune = db.prepare('DELETE FROM agenda_notified WHERE expires < ?');
  // A specific reminder supersedes both defaults, even after its pending rule is consumed.
  function mark(event: Pick<AgendaRule, 'calendarId' | 'id' | 'startMs'>, slot: 'eve' | 'day') {
    return receipt.run(ruleKey(event), slot, event.startMs + 48 * 3600000).changes === 1;
  }
  const lookup = db.prepare('SELECT data FROM agenda_events WHERE id=?');
  const upsert = db.prepare('INSERT OR REPLACE INTO agenda_events VALUES(?,?,?,?)');
  const remove = db.prepare('DELETE FROM agenda_events WHERE id=?');
  const between = db.prepare('SELECT data FROM agenda_events WHERE start < ? AND end > ?');
  const getRule = db.prepare('SELECT data FROM agenda_rules WHERE event=?');
  const dropRule = db.prepare('DELETE FROM agenda_rules WHERE event=?');
  const setRule = db.prepare('INSERT OR REPLACE INTO agenda_rules VALUES(?,?,?)');
  // Take host events and plugin records before external calendars. A bridge
  // outage keeps remote rows pending and must not consume the whole batch.
  const due = db.prepare(`
    SELECT data FROM agenda_rules WHERE due<=?
    ORDER BY CASE WHEN json_extract(data,'$.calendarId')=? OR json_extract(data,'$.calendarId') LIKE 'plugin:%' THEN 0 ELSE 1 END, due LIMIT 100
  `);
  const claim = db.prepare('DELETE FROM agenda_rules WHERE event=? AND data=?');
  function put(rule: AgendaRule) {
    if (rule.notify || rule.routineId || rule.action)
      setRule.run(ruleKey(rule), rule.startMs - rule.minutes * 60000, JSON.stringify(rule));
    else dropRule.run(ruleKey(rule));
  }
  function ruleFor(event: Pick<CalendarEvent, 'calendarId' | 'id' | 'startMs'>): AgendaRule | null {
    const row = getRule.get(ruleKey(event));
    return row ? JSON.parse(String(row.data)) : null;
  }
  function moveRule(
    event: Pick<CalendarEvent, 'calendarId' | 'id' | 'startMs'>,
    startMs: number | null,
  ) {
    if (startMs === event.startMs) return;
    const category = getLabel.get(ruleKey(event))?.category;
    if (category) {
      dropLabel.run(ruleKey(event));
      if (startMs !== null && Number.isFinite(startMs))
        setLabel.run(ruleKey({ ...event, startMs }), category);
    }
    const rule = ruleFor(event);
    if (!rule) return;
    dropRule.run(ruleKey(rule));
    if (startMs !== null && Number.isFinite(startMs)) put({ ...rule, startMs });
  }
  const sending = new Set<string>();
  const sequence = db.prepare(
    "UPDATE agenda_events SET data=json_set(data,'$.sequence',coalesce(json_extract(data,'$.sequence'),0)+1) WHERE id=? RETURNING json_extract(data,'$.sequence') AS n",
  );
  function localEvent(id: string): CalendarEvent | null {
    const row = lookup.get(id);
    return row ? JSON.parse(String(row.data)) : null;
  }
  function write(op: CalendarWrite, details: AgendaDetails = {}, category?: string) {
    const previous = 'occurrence' in op ? localEvent(op.occurrence.id) : null;
    if (previous && sending.has(previous.id)) return { error: 'Envoi en cours.' };
    if (previous?.guests?.length && op.type === 'remove')
      return {
        error: 'Demande à l’agent d’annuler les invitations avant de supprimer cet événement.',
      };
    const priorRule = previous && ruleFor(previous);
    const minutes = details.reminderMinutes;
    if (
      'occurrence' in op &&
      (!previous ||
        previous.modified !== op.occurrence.modified ||
        previous.startMs !== op.occurrence.startMs)
    )
      return { error: 'Cet événement a changé. Actualise avant de réessayer.' };
    let event: CalendarEvent | null = null;
    if (op.type !== 'remove') {
      const d = op.draft;
      if (
        !validTime(d.start) ||
        !validTime(d.end) ||
        ![d.start, d.end].every((v) => /^(19|20|21)/.test(v))
      )
        return { error: 'Vérifie les dates et les heures dans le fuseau de la passerelle.' };
      event = {
        ...previous,
        ...d,
        id: previous?.id ?? randomUUID(),
        calendarId: localCalendar,
        startMs: Date.parse(d.start),
        modified: Math.max(Date.now(), (previous?.modified ?? 0) + 1),
        recurring: false,
      };
      if (details.purpose !== undefined) event.purpose = details.purpose;
      if (details.record)
        event.record = { pluginId: details.record.pluginId, rowId: details.record.rowId };
      else if (details.record === null) delete event.record;
      if (
        minutes != null &&
        (priorRule?.routineId || priorRule?.action) &&
        minutes !== priorRule.minutes
      )
        return {
          error: 'Ce délai est partagé avec une automatisation. Conserve le délai existant.',
        };
      const delay = minutes === undefined && priorRule?.notify ? priorRule.minutes : minutes;
      if (delay != null && event.startMs - delay * 60000 <= Date.now())
        return { error: 'Choisis un rappel dans le futur.' };
    }
    change({}, () => {
      if (previous) {
        remove.run(previous.id);
        moveRule(previous, event?.startMs ?? null);
      }
      if (event && category !== undefined) label({ ...event, category });
      if (event && minutes !== undefined)
        put({
          calendarId: localCalendar,
          id: event.id,
          startMs: event.startMs,
          notify: minutes !== null,
          minutes: minutes ?? priorRule?.minutes ?? 0,
          routineId: priorRule?.routineId ?? null,
          action: priorRule?.action ?? null,
        });
      if (event) upsert.run(event.id, event.start, event.end, JSON.stringify(event));
    });
    return { data: { ok: true, event } };
  }
  function disconnect(ids: string[], sources: string[]) {
    change({ ids, sources }, () => {
      for (const row of db
        .prepare('SELECT event FROM agenda_rules UNION SELECT event FROM agenda_labels')
        .all()) {
        const [calendarId] = JSON.parse(String(row.event));
        if (
          calendarId !== localCalendar &&
          !ids.includes(calendarId) &&
          !sources.some((id) => calendarId === 'plugin:' + id)
        ) {
          dropRule.run(String(row.event));
          dropLabel.run(String(row.event));
        }
      }
    });
  }
  return {
    read,
    change,
    write,
    localEvent,
    beginInvites(id: string) {
      if (sending.has(id)) return null;
      const row = sequence.get(id);
      if (!row) return null;
      sending.add(id);
      return { sequence: Number(row.n), release: () => sending.delete(id) };
    },
    delivered(id: string, email: string, cancel: boolean, organizer: string) {
      const current = localEvent(id)!;
      const guests = (current.guests ?? []).filter((g) => g.email !== email);
      if (!cancel) guests.push({ email, modified: current.modified });
      change({}, () =>
        upsert.run(
          id,
          current.start,
          current.end,
          JSON.stringify({ ...current, guests, organizer }),
        ),
      );
    },
    ruleFor,
    moveRule,
    categories(categories: AgendaState['categories']) {
      change({ categories }, () => {
        db.prepare(
          `DELETE FROM agenda_labels WHERE category != 'none' AND category NOT IN
          (SELECT value FROM json_each(?))`,
        ).run(JSON.stringify(categories.map((c) => c.id)));
      });
    },
    classify(assignment: AgendaAssignment) {
      change({}, () => label(assignment));
    },
    categoryFor(event: CalendarEvent) {
      return getLabel.get(ruleKey(event))?.category as string | undefined;
    },
    pruneNotifications(now: number) {
      prune.run(now);
    },
    claimDefault(event: CalendarEvent, slot: 'eve' | 'day') {
      return !ruleFor(event)?.notify && mark(event, slot);
    },
    pluginChanged(id: string, load: () => UserPlugin | null) {
      const s = read();
      if (!s.sources.includes(id)) return;
      const plugin = load();
      const map = plugin?.manifest.calendar;
      if (!plugin || !map) {
        disconnect(
          s.ids,
          s.sources.filter((source) => source !== id),
        );
        return;
      }
      const rows = db
        .prepare(
          `SELECT event FROM (SELECT event FROM agenda_rules UNION SELECT event FROM agenda_labels)
          WHERE json_extract(event,'$[0]')=?`,
        )
        .all('plugin:' + id);
      if (rows.length)
        transaction(() => {
          for (const row of rows) {
            const [calendarId, rowId, startMs] = JSON.parse(String(row.event));
            const date = plugin.rows.find((r) => r.id === rowId)?.values[map.date];
            moveRule(
              { calendarId, id: rowId, startMs },
              typeof date === 'string' ? Date.parse(date + 'T00:00') : null,
            );
          }
        });
    },
    events(month: string): CalendarEvent[] {
      const next = new Date(month + '-01T12:00');
      next.setMonth(next.getMonth() + 1);
      return between
        .all(wallDay(next) + 'T00:00', month + '-01T00:00')
        .map((row) => JSON.parse(String(row.data)));
    },
    configure(rule: AgendaRule) {
      change({}, () => put(rule));
    },
    due(now: number): AgendaRule[] {
      return due.all(now, localCalendar).map((row) => JSON.parse(String(row.data)));
    },
    claim(rule: AgendaRule) {
      let claimed = false;
      transaction(() => {
        claimed = claim.run(ruleKey(rule), JSON.stringify(rule)).changes === 1;
        if (claimed && rule.notify) {
          mark(rule, 'eve');
          mark(rule, 'day');
        }
      });
      return claimed;
    },
    disconnect,
    watch(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
