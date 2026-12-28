import { z } from 'zod';
import type { UserPluginManifest } from './user-plugins.js';

const id = z.string().min(1).max(1024);
export const calendarIds = z
  .array(id)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length);
export const calendarList = z.array(
  z.strictObject({
    id,
    name: z.string(),
    source: z.string(),
    writable: z.boolean(),
    birthdays: z.boolean().optional(),
  }),
);
export type PluginCalendar = z.infer<typeof calendarList>[number];
// Wall times in the gateway's time zone. An all-day end is exclusive.
const time = z.iso.datetime({ local: true, precision: -1 }).refine((t) => t.length === 16);
const draft = z
  .strictObject({
    title: z.string().trim().min(1).max(512),
    location: z.string().max(2048),
    start: time,
    end: time,
    allDay: z.boolean(),
  })
  .refine(
    (v) =>
      v.start < v.end && (!v.allDay || (v.start.endsWith('T00:00') && v.end.endsWith('T00:00'))),
  );
export type CalendarDraft = z.infer<typeof draft>;
export const calendarOccurrence = z.strictObject({
  id,
  startMs: z.number().int(),
  modified: z.number().int(),
});
const event = z.strictObject({
  ...calendarOccurrence.shape,
  calendarId: id,
  title: z.string(),
  location: z.string(),
  start: time,
  end: time,
  allDay: z.boolean(),
  recurring: z.boolean(),
  purpose: z.string().max(2000).optional(),
  record: z.strictObject({ pluginId: z.string().max(40), rowId: z.uuid() }).optional(),
  sequence: z.number().int().optional(),
  organizer: z.email().optional(),
  guests: z.array(z.strictObject({ email: z.email(), modified: z.number().int() })).optional(),
});
export type CalendarEvent = z.infer<typeof event>;
export const calendarMonth = z.strictObject({
  events: z.array(event),
  calendars: calendarList,
  zone: z.string(),
});
export type CalendarMonth = z.infer<typeof calendarMonth>;

// Provider responses are separate from delivery receipts for local invitations.
const participant = z.strictObject({ name: z.string(), email: z.string().optional() });
export const meetingDetails = z.strictObject({
  notes: z.string(),
  organizer: participant.optional(),
  attendees: z.array(
    participant.extend({
      status: z.enum(['accepted', 'declined', 'tentative', 'pending', 'delegated', 'unknown']),
    }),
  ),
});
export type MeetingDetails = z.infer<typeof meetingDetails>;

const target = { calendarId: id };
const calendarWrite = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('create'), ...target, draft }),
  z.strictObject({ type: z.literal('update'), ...target, occurrence: calendarOccurrence, draft }),
  z.strictObject({ type: z.literal('remove'), ...target, occurrence: calendarOccurrence }),
]);
export type CalendarWrite = z.infer<typeof calendarWrite>;
export const agendaToolOperation = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('month'),
    month: z.string().regex(/^(?:19|20|21)\d\d-(0[1-9]|1[0-2])$/),
  }),
  ...calendarWrite.options,
]);
export const calendarOperation = z.discriminatedUnion('type', [
  ...agendaToolOperation.options,
  z.strictObject({ type: z.literal('list') }),
  z.strictObject({ type: z.literal('details'), ...target, occurrence: calendarOccurrence }),
]);
export type CalendarOperation = z.infer<typeof calendarOperation>;
export function isCalendarWrite(op: CalendarOperation): op is CalendarWrite {
  return 'draft' in op || op.type === 'remove';
}
export const calendarRequest = z.strictObject({
  pluginId: z.string().min(2).max(40),
  revision: z.uuid(),
  operation: calendarOperation,
});

export const agendaPlugin: UserPluginManifest = {
  format: 1,
  id: 'agenda',
  version: '1.0.0',
  name: 'Agenda',
  description: 'Rendez-vous et notes, avec les calendriers du Mac de la passerelle.',
  fields: [
    { key: 'titre', label: 'Titre', type: 'text' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'lieu', label: 'Lieu', type: 'text', optional: true },
    { key: 'note', label: 'Note', type: 'multiline', optional: true },
    { key: 'fait', label: 'Fait', type: 'checkbox' },
  ],
  actions: [{ key: 'terminer', label: 'Fait ou à faire', field: 'fait', operation: 'toggle' }],
  calendar: { title: 'titre', date: 'date' },
  view: { summary: ['titre', 'date', 'lieu', 'fait'] },
};
