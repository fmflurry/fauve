type Field = (value: number) => boolean;

type ParsedCron = {
  readonly minute: Field;
  readonly hour: Field;
  readonly day: Field;
  readonly month: Field;
  readonly weekday: Field;
};

const limits = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  { min: 1, max: 12 },
  { min: 0, max: 6 },
] as const;

function parsePart(part: string, min: number, max: number): Field | null {
  if (part === '*') {
    return () => true;
  }
  const stepped = /^(\*|\d+-\d+)\/(\d+)$/.exec(part);
  if (stepped) {
    const span = stepped[1] ?? '';
    const every = Number(stepped[2]);
    if (!Number.isInteger(every) || every < 1) {
      return null;
    }
    let lo = min;
    let hi = max;
    if (span !== '*') {
      const bounds = span.split('-').map(Number);
      const start = bounds[0];
      const end = bounds[1];
      if (start === undefined || end === undefined || start > end || start < min || end > max) {
        return null;
      }
      lo = start;
      hi = end;
    }
    return (value) => value >= lo && value <= hi && (value - lo) % every === 0;
  }
  const range = /^(\d+)-(\d+)$/.exec(part);
  if (range) {
    const lo = Number(range[1]);
    const hi = Number(range[2]);
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo > hi || lo < min || hi > max) {
      return null;
    }
    return (value) => value >= lo && value <= hi;
  }
  if (!/^\d+$/.test(part)) {
    return null;
  }
  const exact = Number(part);
  if (exact < min || exact > max) {
    return null;
  }
  return (value) => value === exact;
}

function parseField(raw: string, min: number, max: number): Field | null {
  const parts = raw.split(',');
  if (parts.length === 0 || parts.some((part) => part.length === 0)) {
    return null;
  }
  const checks: Field[] = [];
  for (const part of parts) {
    const check = parsePart(part, min, max);
    if (check === null) {
      return null;
    }
    checks.push(check);
  }
  return (value) => checks.some((check) => check(value));
}

function parseCron(expression: string): ParsedCron | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    return null;
  }
  const parsed = fields.map((field, index) => {
    const limit = limits[index];
    if (limit === undefined) {
      return null;
    }
    return parseField(field, limit.min, limit.max);
  });
  if (parsed.some((field) => field === null)) {
    return null;
  }
  const [minute, hour, day, month, weekday] = parsed;
  if (!minute || !hour || !day || !month || !weekday) {
    return null;
  }
  return { minute, hour, day, month, weekday };
}

function matches(parsed: ParsedCron, date: Date): boolean {
  return (
    parsed.minute(date.getUTCMinutes()) &&
    parsed.hour(date.getUTCHours()) &&
    parsed.day(date.getUTCDate()) &&
    parsed.month(date.getUTCMonth() + 1) &&
    parsed.weekday(date.getUTCDay())
  );
}

export function isCronExpression(expression: string): boolean {
  return parseCron(expression) !== null;
}

export function cronMatches(expression: string, date: Date): boolean {
  const parsed = parseCron(expression);
  return parsed !== null && matches(parsed, date);
}

export function nextCron(expression: string, from: Date): Date | null {
  const parsed = parseCron(expression);
  if (parsed === null) {
    return null;
  }
  const cursor = new Date(from.getTime());
  cursor.setUTCSeconds(0, 0);
  cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  const limit = 366 * 24 * 60;
  for (let step = 0; step < limit; step += 1) {
    if (matches(parsed, cursor)) {
      return new Date(cursor.getTime());
    }
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }
  return null;
}
