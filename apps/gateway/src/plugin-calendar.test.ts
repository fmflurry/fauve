import { describe, it, expect, vi } from 'vitest';
import { agendaPlugin, userPluginManifest, calendarRequest } from '@fauve/shared';
import { openBotStore } from './store.js';
import { createCalendarBridge } from './plugin-calendar.js';

const cal = { name: 'Personnel', source: 'iCloud', id: 'cal-a', writable: true };
const operation = { type: 'month', month: '2026-12' };
const draft = {
  title: 'Rendez-vous',
  location: 'Bureau',
  start: '2026-12-20T12:15',
  end: '2026-12-20T13:15',
  allDay: false,
};
const occurrence = { id: 'a', startMs: 1, modified: 1234 };
const event = { ...draft, ...occurrence, calendarId: cal.id, recurring: true };
const month = { events: [event], zone: 'Europe/Paris', calendars: [cal] };

describe('Apple calendar bridge', () => {
  it('validates mappings and rejects invalid intervals', () => {
    expect(
      userPluginManifest.safeParse({ ...agendaPlugin, calendar: { date: 'titre', title: 'date' } })
        .success,
    ).toBe(false);
    const target = { pluginId: 'agenda', revision: crypto.randomUUID() };
    const create = { type: 'create', calendarId: cal.id, draft };
    expect(calendarRequest.safeParse({ ...target, operation: create }).success).toBe(true);
    for (const patch of [{ allDay: true }, { start: draft.end }, { end: '2026-02-31T12:00' }])
      expect(
        calendarRequest.safeParse({
          ...target,
          operation: { ...create, draft: { ...draft, ...patch } },
        }).success,
      ).toBe(false);
  });
  it('coalesces reads, scopes writes and stores only selected calendar ids', async () => {
    const db = openBotStore(':memory:');
    try {
      const store = db.userPlugins;
      const run = vi.fn(async (input: { type: string }): Promise<unknown> =>
        input.type === 'month' ? month : { ok: true },
      );
      const invoke = createCalendarBridge(run);
      store.change({ type: 'install', manifest: agendaPlugin });
      const current = () => store.read('agenda')!;
      const target = () => ({ pluginId: 'agenda', revision: current().revision });
      const read = () => invoke(store, { ...target(), operation });
      expect((await read()).error).toBeTruthy();
      expect(
        store.change({ type: 'calendars', ...target(), ids: [cal.id] }, { botId: 'bot' }),
      ).toBeTruthy();
      expect(store.change({ type: 'calendars', ...target(), ids: [cal.id] })).toBeNull();
      expect(await Promise.all([read(), read()])).toEqual([{ data: month }, { data: month }]);
      expect(run).toHaveBeenCalledTimes(1);
      const write = (op: object) =>
        invoke(store, { ...target(), operation: { calendarId: cal.id, ...op } });
      expect((await write({ type: 'create', draft, calendarId: 'other' })).error).toBeTruthy();
      expect(run).toHaveBeenCalledTimes(1);
      const before = Promise.withResolvers<unknown>();
      run.mockReturnValueOnce(before.promise);
      const old = read();
      expect(await write({ type: 'create', draft })).toEqual({ data: { ok: true } });
      expect(await read()).toEqual({ data: month });
      before.resolve(month);
      expect((await old).error).toBeTruthy();
      expect(await write({ type: 'update', draft, occurrence })).toEqual({ data: { ok: true } });
      run.mockResolvedValueOnce({ error: 'stale' });
      expect((await write({ type: 'remove', occurrence })).error).toContain('changé');
      expect(await write({ type: 'remove', occurrence })).toEqual({ data: { ok: true } });
      expect(current().rows).toEqual([]);
      expect(JSON.stringify(current().manifest)).not.toContain(cal.id);
      run.mockResolvedValueOnce({ ...month, events: [{ ...event, calendarId: 'other' }] });
      expect((await read()).error).toBeTruthy();
      const waiting = read();
      store.change({ type: 'calendars', ...target(), ids: [] });
      expect((await waiting).error).toBeTruthy();
    } finally {
      db.close();
    }
  });
});

it('connects an existing plugin without migrating local entries to Apple', () => {
  const db = openBotStore(':memory:');
  try {
    const store = db.userPlugins;
    const existing = { ...agendaPlugin, calendar: undefined };
    const current = () => store.read('agenda')!;
    const target = () => ({ pluginId: 'agenda', revision: current().revision });
    expect(store.change({ type: 'install', manifest: existing })).toBeNull();
    expect(
      store.change({
        type: 'add',
        ...target(),
        values: { titre: 'Réunion', date: '2026-12-10', fait: false },
      }),
    ).toBeNull();
    const rows = current().rows;
    expect(
      store.change({ type: 'patch', ...target(), patch: { calendar: agendaPlugin.calendar } }),
    ).toBeNull();
    expect(store.change({ type: 'calendars', ...target(), ids: [cal.id] })).toBeNull();
    expect(store.change({ type: 'patch', ...target(), patch: { name: 'Planning' } })).toBeNull();
    expect(store.calendarSelection('agenda', current().revision)).toEqual([cal.id]);
    expect(
      store.change({
        type: 'upgrade',
        ...target(),
        design: { fields: existing.fields, view: existing.view },
      }),
    ).toBeNull();
    expect(current().calendarIds).toBeUndefined();
    expect(current().rows).toEqual(rows);
    expect(store.calendarSelection('agenda', current().revision)).toBeNull();
  } finally {
    db.close();
  }
});
