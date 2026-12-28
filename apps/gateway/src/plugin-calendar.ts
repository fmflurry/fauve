import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  calendarList,
  calendarMonth,
  calendarRequest,
  isCalendarWrite,
  meetingDetails,
  type CalendarOperation,
} from '@fauve/shared';
import type { UserPlugins } from './user-plugins.js';

type RunCalendar = (input: CalendarOperation & { ids: string[] }) => Promise<unknown>;
const runNative: RunCalendar = (input) =>
  new Promise((resolve, reject) => {
    const binary = fileURLToPath(new URL('../dist/plugin-calendar', import.meta.url));
    const child = execFile(
      binary,
      [],
      { timeout: input.type === 'list' ? 90000 : 20000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return reject(error);
        try {
          resolve(JSON.parse(stdout));
        } catch (e) {
          reject(e);
        }
      },
    );
    child.stdin?.on('error', reject);
    child.stdin?.end(JSON.stringify(input));
  });

const messages: Record<string, string> = {
  access:
    'Autorise Fauve à accéder aux calendriers dans Confidentialité et sécurité sur le Mac de la passerelle.',
  unavailable: 'Un calendrier est indisponible. Vérifie la sélection sur le Mac.',
  readonly: 'Ce calendrier est en lecture seule.',
  stale: 'Cet événement a changé dans Calendrier. Actualise avant de réessayer.',
  invalid: 'Vérifie les dates et les heures dans le fuseau du Mac.',
  failed: 'Calendrier n’a pas confirmé cette opération. Actualise avant de réessayer.',
};

export type CalendarBridge = ReturnType<typeof createCalendarBridge>;
export function createCalendarBridge(run: RunCalendar = runNative) {
  const pending = new Map<string, Promise<unknown>>();
  let writing = false;
  let generation = 0;
  return async (store: Pick<UserPlugins, 'calendarSelection'>, body: unknown) => {
    const parsed = calendarRequest.safeParse(body);
    if (!parsed.success) return { error: 'Vérifie le calendrier, le titre et les horaires.' };
    const { pluginId, revision, operation } = parsed.data;
    const ids = store.calendarSelection(pluginId, revision);
    if (!ids) return { error: 'Agenda indisponible ou modifié. Recharge la page.' };
    if (
      operation.type !== 'list' &&
      (!ids.length || ('calendarId' in operation && !ids.includes(operation.calendarId)))
    )
      return { error: 'Sélectionne le calendrier dans ce plugin.' };
    const write = isCalendarWrite(operation);
    if (writing) return { error: 'Une écriture est en cours. Actualise dans un instant.' };
    const input = { ...operation, ids };
    // A read started before an edit cannot satisfy the refresh that follows it.
    const started = generation;
    const key = JSON.stringify([started, input]);
    if (write) writing = true;
    try {
      let task = pending.get(key);
      if (!task) {
        if (pending.size >= 6) return { error: 'Calendrier occupé. Réessaie dans un instant.' };
        task = run(input).finally(() => pending.delete(key));
        pending.set(key, task);
      }
      const result = await task;
      if (
        result &&
        typeof result === 'object' &&
        'error' in result &&
        typeof result.error === 'string' &&
        Object.hasOwn(messages, result.error)
      )
        return { error: messages[result.error]! };
      if (write) {
        return result && typeof result === 'object' && 'ok' in result && result.ok === true
          ? { data: { ok: true } }
          : { error: messages['failed']! };
      }
      if (started !== generation) return { error: messages['stale']! };
      if (!store.calendarSelection(pluginId, revision)) return { error: 'La sélection a changé.' };
      if (operation.type === 'list') return { data: calendarList.parse(result) };
      if (operation.type === 'details') return { data: meetingDetails.parse(result) };
      const month = calendarMonth.parse(result);
      if (
        month.events.some((e) => !ids.includes(e.calendarId)) ||
        month.calendars.some((c) => !ids.includes(c.id))
      )
        return { error: messages['failed']! };
      return { data: month };
    } catch {
      return { error: messages['failed']! };
    } finally {
      if (write) {
        writing = false;
        generation++;
      }
    }
  };
}
