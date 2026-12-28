import { translate } from '@/core/i18n';
import type { GolemTemplate } from '@fauve/shared';

type TemplateRoutine = NonNullable<GolemTemplate['routine']>;

let defaultFormatter: Intl.DateTimeFormat | null = null;

function formatterFor(timeZone?: string): Intl.DateTimeFormat {
  if (!timeZone) {
    defaultFormatter ??= new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    });
    return defaultFormatter;
  }
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
    timeZone,
  });
}

export function routineScheduleLabel(
  schedule: string,
  timeZone?: string,
  referenceDate: Date = new Date(),
): string {
  const parts = schedule.trim().split(/\s+/);
  if (parts.length !== 5) return schedule;
  const [minRaw, hourRaw, dom, month, dow] = parts;
  const minute = Number(minRaw);
  const hour = Number(hourRaw);
  if (
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59 ||
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23 ||
    dom !== '*' ||
    month !== '*'
  ) {
    return schedule;
  }
  const cadence = dow === '1-5' ? translate('Weekdays') : dow === '*' ? translate('Daily') : null;
  if (!cadence) return schedule;
  const date = new Date(
    Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth(),
      referenceDate.getUTCDate(),
      hour,
      minute,
    ),
  );
  try {
    const time = formatterFor(timeZone).format(date);
    return `${cadence} at ${time}`;
  } catch {
    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    return translate('{0} at {1}:{2} UTC', cadence, hh, mm);
  }
}

export function routineOptionLabel(
  routine: TemplateRoutine,
  timeZone?: string,
  referenceDate?: Date,
): string {
  const summary = routine.prompt.trim().replace(/\.$/, '');
  return `${summary} (${routineScheduleLabel(routine.schedule, timeZone, referenceDate)})`;
}
