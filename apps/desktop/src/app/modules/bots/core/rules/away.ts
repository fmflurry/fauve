export const awayAfterMs = 30 * 60_000;

const key = (part: string, server: string): string => `fauve.${part}.${server}`;

function read(name: string): number | null {
  try {
    const at = Number(localStorage.getItem(name) ?? '');
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}

function write(name: string, at: number | null): void {
  try {
    if (at === null) {
      localStorage.removeItem(name);
    } else {
      localStorage.setItem(name, String(at));
    }
  } catch {
    // A private window may refuse storage: there is no recap there.
  }
}

// The start of the absence still to be told, or null. An untold absence keeps its first start.
export function noteActive(server: string, now: number, onReturn?: () => void): number | null {
  const last = read(key('lastActive', server));
  const untold = read(key('awaySince', server));
  write(key('lastActive', server), now);
  if (last === null || now - last < awayAfterMs) {
    return untold;
  }
  onReturn?.();
  const since = untold ?? last;
  write(key('awaySince', server), since);
  return since;
}

export function forgetAbsence(server: string): void {
  write(key('awaySince', server), null);
}
