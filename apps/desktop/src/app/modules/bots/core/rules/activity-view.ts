import { locale, translate } from '@/core/i18n';
import {
  activityActive,
  activityEndedKeptMs,
  activityLive,
  type ActivityChanged,
  type ActivityItem,
  type ActivityKind,
  type ActivityState,
} from '@fauve/shared';

export function liveCount(
  counts: ActivityChanged | null,
  botIds: readonly string[] | null,
): number {
  if (counts === null) {
    return 0;
  }
  if (botIds === null) {
    return counts.golems.reduce((sum, entry) => sum + entry.running, counts.other);
  }
  const wanted = new Set(botIds);
  return counts.golems.reduce(
    (sum, entry) => (wanted.has(entry.botId) ? sum + entry.running : sum),
    0,
  );
}

export function activityWorking(counts: ActivityChanged | null): boolean {
  return liveCount(counts, null) > 0;
}

export function counterText(count: number): string | null {
  return count <= 0 ? null : count > 9 ? '9+' : String(count);
}

export function activeCount(items: readonly ActivityItem[]): number {
  return items.filter((item) => activityActive(item.state)).length;
}

export function badgeText(count: number): string {
  return `${count} running`;
}

export function badgeLabel(count: number, golem: string | null): string {
  const work =
    count === 1
      ? translate('1 background task running')
      : translate('{0} background tasks running', count);
  return golem === null
    ? translate('{0}. Open activity', work)
    : translate('{0}: {1}. Open activity', golem, work);
}

export const kindWords: Readonly<Record<ActivityKind, string>> = {
  get agent() {
    return translate('Agent session');
  },
  get tmux() {
    return translate('tmux session');
  },
  get job() {
    return translate('Background job');
  },
  get queued() {
    return translate('Queued run');
  },
  get pr() {
    return translate('PR watch');
  },
  cloud: 'Claude Code cloud',
};

export const stateWords: Readonly<Record<ActivityState, string>> = {
  get detected() {
    return translate('Starting');
  },
  running: 'Running',
  get idle() {
    return translate('Idle');
  },
  get waiting() {
    return translate('Waiting');
  },
  get ended() {
    return translate('Ended');
  },
  get unknown() {
    return translate('Status unknown');
  },
};

export function teleportCommand(sessionId: string): string {
  return `claude --teleport ${sessionId}`;
}

export function cloudPage(sessionId: string): string {
  return `https://claude.ai/code/${sessionId}`;
}

export function clockTime(ms: number, now: number): string {
  const at = new Date(ms);
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return at.toDateString() === new Date(now).toDateString()
    ? time
    : `${at.getDate()} ${at.toLocaleString(locale(), { month: 'short' })} ${time}`;
}

export function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`;
  }
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

export function itemTiming(item: ActivityItem, now: number): string {
  const started = Date.parse(item.startedAt);
  if (item.kind === 'cloud') {
    return translate('Started {0}', clockTime(started, now));
  }
  if (item.state === 'ended') {
    const ended = Date.parse(item.endedAt ?? item.startedAt);
    const code =
      item.exitCode !== null
        ? `exit ${item.exitCode}`
        : item.job?.signal !== null && item.job?.signal !== undefined
          ? `signal ${item.job.signal}`
          : translate('exit code unknown');
    return `${code} · ran ${elapsed(ended - started)} · ${elapsed(now - ended)} ago`;
  }
  if (item.state === 'waiting') {
    return `for ${elapsed(now - started)}`;
  }
  return elapsed(now - started);
}

export function visibleItems(
  items: readonly ActivityItem[],
  scope: readonly string[] | null,
  now: number,
): ActivityItem[] {
  const wanted = scope === null ? null : new Set(scope);
  return items.filter(
    (item) =>
      (wanted === null || (item.botId !== null && wanted.has(item.botId))) &&
      (item.endedAt === null || now - Date.parse(item.endedAt) < activityEndedKeptMs),
  );
}

export type ActivityGroup = {
  readonly key: string;
  readonly title: string;
  readonly items: readonly ActivityItem[];
};

export function groupItems(
  items: readonly ActivityItem[],
  name: (botId: string) => string,
): ActivityGroup[] {
  const groups = new Map<string, ActivityItem[]>();
  for (const item of items) {
    const key = item.botId ?? '';
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const named = [...groups]
    .filter(([key]) => key !== '')
    .map(([key, list]) => ({ key, title: name(key), items: list }));
  const other = groups.get('');
  return other === undefined
    ? named
    : [...named, { key: '', title: translate('Other'), items: other }];
}

export type GolemFilterEntry = {
  readonly key: string;
  readonly title: string;
  readonly total: number;
  readonly active: number;
};

export const otherFilterKey = '';

export function filterKeyOf(item: ActivityItem): string {
  return item.botId ?? otherFilterKey;
}

export function golemFilters(
  items: readonly ActivityItem[],
  name: (botId: string) => string,
): GolemFilterEntry[] {
  return groupItems(items, name).map((group) => ({
    key: group.key,
    title: group.title,
    total: group.items.length,
    active: activeCount(group.items),
  }));
}

export function shownItems(
  items: readonly ActivityItem[],
  hidden: ReadonlySet<string>,
): ActivityItem[] {
  return hidden.size === 0 ? [...items] : items.filter((item) => !hidden.has(filterKeyOf(item)));
}

export function readHiddenGolems(raw: string | null): ReadonlySet<string> {
  if (raw === null) {
    return new Set();
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(
          parsed.filter(
            (entry): entry is string => typeof entry === 'string' && entry.length <= 200,
          ),
        )
      : new Set();
  } catch {
    return new Set();
  }
}

export function writeHiddenGolems(hidden: ReadonlySet<string>): string {
  return JSON.stringify([...hidden].sort());
}

export function toggleHidden(hidden: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(hidden);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  return next;
}

export function isLiveItem(item: ActivityItem): boolean {
  return activityLive(item.state);
}

export type ActivityDialogState =
  | { readonly open: false }
  | { readonly open: true; readonly view: 'list'; readonly focus: string | null }
  | {
      readonly open: true;
      readonly view: 'detail';
      readonly itemId: string;
      readonly follow: boolean;
    };

export type ActivityDialogEvent =
  | { readonly type: 'open' }
  | { readonly type: 'select'; readonly itemId: string }
  | { readonly type: 'back' }
  | { readonly type: 'scrolledUp' }
  | { readonly type: 'atBottom' }
  | { readonly type: 'jumpLive' }
  | { readonly type: 'gone'; readonly ids: ReadonlySet<string> }
  | { readonly type: 'close' };

export const dialogClosed: ActivityDialogState = { open: false };

export function dialogStep(
  state: ActivityDialogState,
  event: ActivityDialogEvent,
): ActivityDialogState {
  if (event.type === 'close') {
    return dialogClosed;
  }
  if (!state.open) {
    return event.type === 'open' ? { open: true, view: 'list', focus: null } : state;
  }
  switch (event.type) {
    case 'open':
      return state;
    case 'select':
      return { open: true, view: 'detail', itemId: event.itemId, follow: true };
    case 'back':
      return {
        open: true,
        view: 'list',
        focus: state.view === 'detail' ? state.itemId : state.focus,
      };
    case 'scrolledUp':
      return state.view === 'detail' && state.follow ? { ...state, follow: false } : state;
    case 'atBottom':
    case 'jumpLive':
      return state.view === 'detail' && !state.follow ? { ...state, follow: true } : state;
    case 'gone':
      return state.view === 'detail' && !event.ids.has(state.itemId)
        ? { open: true, view: 'list', focus: null }
        : state;
  }
}

export function nextIndex(current: number, length: number, key: string): number {
  if (length === 0) {
    return -1;
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return length - 1;
  }
  const step =
    key === 'ArrowDown' || key === 'ArrowRight'
      ? 1
      : key === 'ArrowUp' || key === 'ArrowLeft'
        ? -1
        : 0;
  if (current < 0) {
    return step < 0 ? length - 1 : 0;
  }
  return (current + step + length) % length;
}

export function atEnd(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  return scrollHeight - (scrollTop + clientHeight) <= 24;
}

export function blankPane(text: string | null): boolean {
  return text !== null && text.trim() === '';
}
