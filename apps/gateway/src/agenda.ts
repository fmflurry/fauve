import {
  agendaId,
  calendarMonth,
  isCalendarWrite,
  localCalendar,
  type AgendaCommand,
  type AgendaMonth,
  type AgendaRule,
  type AgendaState,
  type CalendarEvent,
  type CalendarOperation,
} from '@fauve/shared';
import { ruleKey, wallDay } from './agenda-store.js';
import type { CalendarBridge } from './plugin-calendar.js';
import type { BotStore } from './store.js';

const stale = 'L’agenda a changé. Actualise avant de réessayer.';
const local = { id: localCalendar, name: 'Agenda', source: 'Fauve', writable: true };
export function linkedEvents(store: BotStore, sources: string[], month: string) {
  const events: CalendarEvent[] = [];
  const calendars: AgendaMonth['calendars'] = [];
  for (const id of sources) {
    const plugin = store.userPlugins.read(id);
    const map = plugin?.manifest.calendar;
    if (!plugin?.enabled || !map) continue;
    const calendarId = 'plugin:' + id;
    calendars.push({
      id: calendarId,
      source: 'Plugins',
      name: plugin.manifest.name,
      writable: false,
    });
    for (const row of plugin.rows) {
      const day = row.values[map.date];
      if (typeof day !== 'string' || !day.startsWith(month)) continue;
      const start = day + 'T00:00';
      const next = new Date(start);
      next.setDate(next.getDate() + 1);
      events.push({
        calendarId,
        id: row.id,
        title: String(row.values[map.title]),
        location: '',
        allDay: true,
        start,
        startMs: Date.parse(start),
        end: wallDay(next) + 'T00:00',
        modified: 0,
        recurring: false,
      });
    }
  }
  return { events, calendars };
}

function native(
  store: BotStore,
  bridge: CalendarBridge | undefined,
  revision: string,
  operation: CalendarOperation,
  ids?: string[],
) {
  if (!bridge) return { error: 'Connecter un calendrier nécessite une passerelle sur Mac.' };
  return bridge(
    {
      calendarSelection: () => {
        const s = store.agenda.read();
        if (!s.enabled || s.revision !== revision) return null;
        return ids ? ids.filter((id) => s.ids.includes(id)) : s.ids;
      },
    },
    { pluginId: agendaId, revision, operation },
  );
}

export async function readAgenda(
  store: BotStore,
  bridge: CalendarBridge | undefined,
  s: AgendaState,
  month: string,
  owner = true,
) {
  const view: AgendaMonth = {
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    calendars: [local],
    events: [],
    rules: [],
    assignments: [],
    routines: [],
  };
  if (s.ids.length) {
    const reply = await native(store, bridge, s.revision, { type: 'month', month }, s.ids);
    if (reply.error) view.warning = reply.error;
    else if ('data' in reply) {
      const remote = calendarMonth.parse(reply.data);
      view.events.push(...remote.events);
      view.calendars.push(...remote.calendars);
    }
  }
  view.events.push(...store.agenda.events(month));
  if (owner) {
    const linked = linkedEvents(store, s.sources, month);
    view.events.push(...linked.events);
    view.calendars.push(...linked.calendars);
    for (const e of view.events) {
      const category = store.agenda.categoryFor(e);
      if (category)
        view.assignments.push({ id: e.id, calendarId: e.calendarId, startMs: e.startMs, category });
      const rule = store.agenda.ruleFor(e);
      if (rule) view.rules.push(rule);
    }
    for (const bot of store.listBots()) {
      if (store.golemShared(bot.id)) continue;
      for (const r of store.listRoutines(bot.id) ?? [])
        if (!r.once) view.routines.push({ id: r.id, name: bot.name + ' · ' + r.name });
    }
  }
  view.events.sort((a, b) => a.startMs - b.startMs);
  return view;
}

export function actionCommand(store: BotStore, action: NonNullable<AgendaRule['action']>) {
  const p = store.userPlugins.read(action.pluginId);
  if (
    !p?.enabled ||
    !p.rows.some((r) => r.id === action.rowId) ||
    !p.manifest.actions.some((a) => a.key === action.action)
  )
    return null;
  return { type: 'action' as const, ...action, revision: p.revision };
}

export async function agendaRequest(
  store: BotStore,
  bridge: CalendarBridge | undefined,
  cmd: AgendaCommand,
): Promise<{ data: unknown; error?: undefined } | { error: string; data?: undefined }> {
  const agenda = store.agenda;
  const s = agenda.read();
  if (s.revision !== cmd.revision) return { error: stale };
  if (cmd.type === 'enable') {
    agenda.change({ enabled: cmd.enabled });
    return { data: agenda.read() };
  }
  if (!s.enabled) return { error: 'Agenda désactivé.' };
  const choice =
    cmd.type === 'classify'
      ? cmd.assignment.category
      : cmd.type === 'calendar'
        ? cmd.category
        : undefined;
  if (
    choice !== undefined &&
    choice !== 'auto' &&
    choice !== 'none' &&
    !s.categories.some((c) => c.id === choice)
  )
    return { error: 'Catégorie indisponible.' };
  switch (cmd.type) {
    case 'categories':
      agenda.categories(cmd.categories);
      return { data: agenda.read() };
    case 'agents':
      agenda.change({ agents: cmd.agents });
      return { data: agenda.read() };
    case 'connect':
      if (
        cmd.ids.some((id) => id === localCalendar || id.startsWith('plugin:')) ||
        new Set(cmd.sources).size !== cmd.sources.length ||
        cmd.sources.some((id) => {
          const p = store.userPlugins.read(id);
          return !p?.enabled || !p.manifest.calendar;
        })
      )
        return { error: 'Source indisponible.' };
      agenda.disconnect(cmd.ids, cmd.sources);
      return { data: agenda.read() };
    case 'classify':
    case 'rule': {
      const target = cmd.type === 'classify' ? cmd.assignment : cmd.rule;
      const time = new Date(target.startMs);
      if (!Number.isFinite(time.getTime())) return { error: 'Date invalide.' };
      const view = await readAgenda(store, bridge, s, wallDay(time).slice(0, 7));
      if (
        agenda.read().revision !== s.revision ||
        !view.events.some((e) => ruleKey(e) === ruleKey(target))
      )
        return { error: stale };
      if (cmd.type === 'classify') {
        agenda.classify(cmd.assignment);
        return { data: agenda.read() };
      }
      const rule = cmd.rule;
      if (rule.routineId && !view.routines.some((r) => r.id === rule.routineId))
        return { error: 'Routine indisponible.' };
      if (rule.action && !actionCommand(store, rule.action))
        return { error: 'Action indisponible.' };
      if (
        (rule.notify || rule.routineId || rule.action) &&
        rule.startMs - rule.minutes * 60000 <= Date.now()
      )
        return { error: 'Choisis un déclenchement dans le futur.' };
      agenda.configure(rule);
      return { data: agenda.read() };
    }
    case 'calendar': {
      const op = cmd.operation;
      if (cmd.category !== undefined && (!('draft' in op) || op.calendarId !== localCalendar))
        return { error: 'Classe cet événement après son enregistrement.' };
      if (op.type === 'month') {
        const data = await readAgenda(store, bridge, s, op.month);
        return agenda.read().revision === s.revision ? { data } : { error: stale };
      }
      if (isCalendarWrite(op) && op.calendarId === localCalendar)
        return agenda.write(op, {}, cmd.category);
      const response = await native(store, bridge, s.revision, op);
      if (response.error) return { error: response.error };
      if (isCalendarWrite(op)) {
        agenda.change({}, () => {
          if ('occurrence' in op)
            agenda.moveRule(
              { ...op.occurrence, calendarId: op.calendarId },
              op.type === 'update' ? Date.parse(op.draft.start) : null,
            );
        });
      }
      return { data: 'data' in response ? response.data : null };
    }
  }
}
