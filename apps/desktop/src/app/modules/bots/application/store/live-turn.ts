import { EMPTY, Observable, concat, of, throwError, type MonoTypeOperatorFunction } from 'rxjs';
import { immutable } from 'flurryx';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';

export function writeOnSettle<T>(write: (end: Observable<T>) => void): MonoTypeOperatorFunction<T> {
  return (source) =>
    new Observable<T>((subscriber) => {
      let held: { readonly value: T } | null = null;
      const ended = (tail: Observable<never>): Observable<T> =>
        held === null ? tail : concat(of(held.value), tail);
      return source.subscribe({
        next: (value) => {
          held = { value };
          subscriber.next(value);
        },
        error: (error: unknown) => {
          write(ended(throwError(() => error)));
          subscriber.error(error);
        },
        complete: () => {
          if (held !== null) {
            write(ended(EMPTY));
          }
          subscriber.complete();
        },
      });
    });
}

export function keepRows(
  held: readonly ChatMessage[] | undefined,
  read: readonly ChatMessage[],
): ChatMessage[] {
  const known = new Map((held ?? []).map((row) => [row.id, row] as const));
  let changed = held === undefined || held.length !== read.length;
  const rows = read.map((row, index) => {
    const kept = known.get(row.id);
    const same =
      kept !== undefined && (kept === row || JSON.stringify(kept) === JSON.stringify(row));
    if (!changed && (!same || held?.[index] !== kept)) {
      changed = true;
    }
    return same ? kept : row;
  });
  return changed ? immutable(rows) : (held as ChatMessage[]);
}
