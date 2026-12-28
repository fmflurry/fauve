import { createTransport, type SendMailOptions } from 'nodemailer';
import { agendaEmail, agendaInvite, type CalendarEvent } from '@fauve/shared';
import type { BotStore } from './store.js';
import { fenced, result } from './browser-mcp.js';

export type AgendaMail = { from: string; send: (message: SendMailOptions) => Promise<unknown> };
export function agendaMail(env: NodeJS.ProcessEnv): AgendaMail | undefined {
  const {
    FAUVE_AGENDA_SMTP_HOST: host,
    FAUVE_AGENDA_SMTP_USER: user,
    FAUVE_AGENDA_SMTP_PASSWORD: pass,
    FAUVE_AGENDA_FROM: from,
  } = env;
  if (!host || !user || !pass || !from || !agendaEmail.safeParse(from).success) return;
  const smtp = createTransport({
    host,
    port: 465,
    secure: true,
    auth: { user, pass },
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  return { from, send: (message) => smtp.sendMail(message) };
}

// RFC 5545 folds at 75 octets, including the continuation space.
function fold(line: string) {
  let bytes = 0,
    output = '';
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 75) {
      output += '\r\n ';
      bytes = 1;
    }
    output += char;
    bytes += size;
  }
  return output;
}
const escapeText = (s: string) => s.replace(/([\\;,])/g, '\\$1').replace(/\r\n?|\n/g, '\\n');
const utc = (time: Date) =>
  time
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
function message(
  event: CalendarEvent,
  from: string,
  to: string,
  sequence: number,
  cancel: boolean,
): SendMailOptions {
  const { title, location, start, end, allDay, purpose = '' } = event;
  const when = (date: string) =>
    allDay ? ';VALUE=DATE:' + date.slice(0, 10).replaceAll('-', '') : ':' + utc(new Date(date));
  const method = cancel ? 'CANCEL' : 'REQUEST';
  const content = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Fauve//Agenda//FR',
    'METHOD:' + method,
    'BEGIN:VEVENT',
    'UID:' + event.id + '@fauve',
    'DTSTAMP:' + utc(new Date()),
    'SEQUENCE:' + sequence,
    'ORGANIZER:mailto:' + from,
    (cancel ? 'ATTENDEE:' : 'ATTENDEE;RSVP=TRUE:') + 'mailto:' + to,
    'DTSTART' + when(start),
    'DTEND' + when(end),
    'SUMMARY:' + escapeText(title),
    'LOCATION:' + escapeText(location),
    'DESCRIPTION:' + escapeText(purpose),
    'STATUS:' + (cancel ? 'CANCELLED' : 'CONFIRMED'),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n');
  const subject = (cancel ? 'Annulation · ' : 'Invitation · ') + title.replace(/[\n\r]/g, ' ');
  return {
    from,
    to,
    subject,
    text: [
      subject,
      start + ' – ' + end + ' (' + Intl.DateTimeFormat().resolvedOptions().timeZone + ')',
      location,
      purpose,
    ].join('\n'),
    icalEvent: { method, filename: 'agenda.ics', content },
  };
}

export async function invite(
  store: BotStore,
  mail: AgendaMail | undefined,
  input: unknown,
  approve: ((summary: string) => Promise<boolean>) | undefined,
  authorized: () => boolean,
) {
  const parsed = agendaInvite.safeParse(input);
  if (!parsed.success) return result('Invalid invitation.', true);
  if (!mail)
    return result(
      'Envoi indisponible. Configure le serveur SMTP de l’agenda sur la passerelle.',
      true,
    );
  const { occurrence, emails, method } = parsed.data;
  const cancel = method === 'CANCEL';
  const event = store.agenda.localEvent(occurrence.id);
  if (!event || event.modified !== occurrence.modified || event.startMs !== occurrence.startMs)
    return result('Événement local indisponible ou modifié.', true);
  if (event.organizer && event.organizer !== mail.from)
    return result('Organisateur différent.', true);
  const guests = event.guests ?? [];
  const recipients = [...new Set(emails.map((e) => e.toLowerCase()))].filter((email) => {
    const guest = guests.find((g) => g.email === email);
    return cancel ? !!guest : guest?.modified !== event.modified;
  });
  if (!recipients.length)
    return result(cancel ? 'Aucune invitation à annuler.' : 'Invitations déjà à jour.');
  if (!cancel && new Set([...guests.map((g) => g.email), ...recipients]).size > 10)
    return result('Dix invités maximum.', true);
  const { title, location, start, end, allDay, purpose } = event;
  const question = [
    cancel ? 'Annuler ces invitations par courriel ?' : 'Envoyer ces invitations par courriel ?',
    'De ' + mail.from,
    'À ' + recipients.join(', '),
    'Événement · ' + JSON.stringify(title),
    (allDay ? 'Journée entière · ' : '') +
      start.replace('T', ' ') +
      ' → ' +
      end.replace('T', ' ') +
      ' (' +
      Intl.DateTimeFormat().resolvedOptions().timeZone +
      ')',
    ...(location ? ['Lieu · ' + JSON.stringify(location)] : []),
    ...(purpose ? ['Objet · ' + JSON.stringify(purpose)] : []),
  ].join('\n');
  const revision = store.agenda.read().revision;
  if (!(await approve?.(question)) || !authorized() || store.agenda.read().revision !== revision)
    return result('Envoi refusé ou agenda modifié.', true);
  const lock = store.agenda.beginInvites(event.id);
  if (!lock) return result('Envoi en cours.', true);
  const accepted: string[] = [],
    failed: string[] = [];
  try {
    for (const email of recipients) {
      if (!authorized()) {
        failed.push(email);
        continue;
      }
      try {
        await mail.send(message(event, mail.from, email, lock.sequence, cancel));
      } catch {
        failed.push(email);
        continue;
      }
      store.agenda.delivered(event.id, email, cancel, mail.from);
      accepted.push(email);
    }
  } finally {
    lock.release();
  }
  return result(fenced(JSON.stringify({ method, accepted, failed }), 'agenda'), failed.length > 0);
}
