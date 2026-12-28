import { foldText } from '@fauve/shared';
import { wallDay } from './agenda-store.js';

const weekdays = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'dimanche',
  'lundi',
  'mardi',
  'mercredi',
  'jeudi',
  'vendredi',
  'samedi',
];
const dayPattern = new RegExp(
  '\\b(' + weekdays.join('|') + "|today|tomorrow|demain|aujourd'hui|\\d{4}-\\d{2}-\\d{2})\\b",
  'g',
);
const normalize = (text: string) => foldText(text).replaceAll('’', "'").replace(/\s+/g, ' ').trim();
const stop = new Set(
  'the for with and our this that from about into before after will need have must done moved sent send check review test taking over waiting results les des sur pour dans avec une est dois vais avant apres fait fini termine reporte envoyer verifier'.split(
    ' ',
  ),
);
function topics(text: string) {
  return new Set(
    (
      normalize(text)
        .replace(dayPattern, '')
        .match(/[\p{L}\d]{3,}/gu) ?? []
    ).filter((s) => !stop.has(s)),
  );
}

// Leave the original wording in the evidence. The due date can change independently.
const trailingDay = new RegExp(
  " (?:by |on |before |pour |avant |le |d'ici )?" + dayPattern.source + '[.!]?$',
);
export function planTitle(text: string) {
  const clean = text.trim().replace(/\s+/g, ' ');
  const folded = normalize(clean);
  if (folded.match(dayPattern)?.length !== 1) return text;
  const suffix = folded.match(trailingDay)?.[0];
  if (!suffix) return text;
  return clean.split(' ').slice(0, -suffix.trim().split(' ').length).join(' ') || text;
}

export function nextDay(date: Date, days = 1) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return wallDay(d);
}
function deadline(text: string, now: Date) {
  const days = text.match(dayPattern);
  if (
    days?.length !== 1 ||
    /\b(?:not|except|unless|maybe|perhaps|pas|sauf|peut-etre|last|next week|dernier)\b/.test(text)
  )
    return null;
  const day = days[0] ?? '';
  if (day === 'today' || day === "aujourd'hui") return wallDay(now);
  if (day === 'tomorrow' || day === 'demain') return nextDay(now);
  if (/^\d/.test(day)) {
    const date = new Date(day + 'T12:00:00');
    return wallDay(date) === day ? day : null;
  }
  const diff = ((weekdays.indexOf(day) % 7) - now.getDay() + 7) % 7;
  return nextDay(now, diff || 7);
}

type Candidate = { id: string; title: string; adjacent: boolean };
export function interpret(message: string, now: Date, open: Candidate[]) {
  const text = normalize(message);
  if (
    !text ||
    text.length > 400 ||
    /[\n\r\x60?]|https?:\/\/|@|«secret|^\s*[/>]/i.test(message) ||
    /\b(?:if|maybe|perhaps|unless|might|could|si|peut-etre|not yet|pas encore|won't|can't|didn't|haven't|cannot|ne pas)\b/.test(
      text,
    )
  )
    return null;
  const due = deadline(text, now);
  if (
    due &&
    open.length === 1 &&
    open[0]?.adjacent &&
    /^(?:actually,? i'll do it|make that|finalement,? je le ferai) (?:on |by )?[\w'-]+[.!]?$/.test(
      text,
    )
  ) {
    return { id: open[0].id, status: 'open', due } as const;
  }
  const promise =
    /^(?:i'll|i will|i must|i need to|i have to|i'm going to|remind me to|je dois|je vais|il faut que je|rappelle-moi de) (?!not\b|pas\b)/.test(
      text,
    );
  const cancelled =
    /\b(?:cancelled|canceled|cancel|forget about|no longer needed|annulee?|abandonne)\b/.test(text);
  const waiting =
    /\b(?:taking over|takes over|handed off|waiting for|waiting on|s'en occupe|prend le relais|j'attends|en attente de)\b/.test(
      text,
    );
  const completed =
    /\b(?:done|completed|finished|i sent|i've sent|i checked|i've checked|j'ai envoye|j'ai fini|c'est fait|termine[es]?)\b/.test(
      text,
    );
  const moved =
    due &&
    /\b(?:moved|rescheduled|postponed|delayed|instead|now due|pushed back|reporte[e]?|decale[e]?|finalement|plutot)\b/.test(
      text,
    );
  if (!promise && !waiting && !completed && !cancelled && !moved) return null;
  if (/\b(?:not|isn't|wasn't|aren't|weren't|pas|never|jamais)\b/.test(text)) return null;
  const words = topics(text);
  if (!words.size) return null;
  const matches = open.filter((item) => [...topics(item.title)].some((word) => words.has(word)));
  if (matches.length > 1) return null;
  const found = matches[0];
  if (found && (!promise || moved || waiting || normalize(found.title) === text)) {
    if (cancelled) return { id: found.id, status: 'dismissed', due: null } as const;
    if (waiting) return { id: found.id, status: 'waiting', due: null } as const;
    if (completed) return { id: found.id, status: 'done', due: null } as const;
    if (moved) return { id: found.id, status: 'open', due } as const;
    return null;
  }
  if (cancelled || completed || moved || (!promise && !waiting)) return null;
  return { id: null, status: waiting ? 'waiting' : 'open', due } as const;
}

// A suggestion needs the same request on different days. Never turn arbitrary chat into a job.
export function recurringRequest(message: string) {
  const key = normalize(message)
    .replace(/^(?:(?:can|could|would) you |(?:peux|pourrais)-tu |please |merci de )+/, '')
    .replace(/^(verifie|resume|liste|montre|cherche|compare|regarde)r\b/, '$1')
    .replace(/[.!? ]+$/, '');
  if (
    message.length > 300 ||
    /[\n\r\x60@]|https?:\/\/|«secret/i.test(message) ||
    key.length < 10 ||
    !/^(?:check|review|summari[sz]e|list|show|scan|find|compare|verify|verifie|resume|liste|montre|cherche|compare|regarde)\b/.test(
      key,
    )
  )
    return null;
  return key;
}
