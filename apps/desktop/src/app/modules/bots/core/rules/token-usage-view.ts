import { computed } from '@angular/core';
import { locale, translate } from '@/core/i18n';
import type {
  TokenUsageSession,
  TokenUsageSessionSort,
  TokenUsageTotals,
} from '@fauve/shared/token-usage';

export type UsageSortKey = TokenUsageSessionSort;
export type UsageSort = { readonly key: UsageSortKey; readonly descending: boolean };

export function formatTokens(count: number | null): string {
  if (count === null) {
    return 'unknown';
  }
  if (count < 1000) {
    return String(count);
  }
  if (count < 1_000_000) {
    return `${trimmed(count / 1000)}k`;
  }
  return `${trimmed(count / 1_000_000)}M`;
}

function trimmed(value: number): string {
  return (value >= 100 ? value.toFixed(0) : value.toFixed(1)).replace(/\.0$/, '');
}

export function exactTokens(count: number | null): string {
  return count === null
    ? translate('Not reported by the provider')
    : `${count.toLocaleString(locale())} tokens`;
}

export function barShare(count: number | null, largest: number): number {
  if (count === null || largest <= 0) {
    return 0;
  }
  return Math.max(1, Math.round((count / largest) * 100));
}

export function largestTotal(rows: readonly Pick<TokenUsageTotals, 'totalTokens'>[]): number {
  return rows.reduce((max, row) => Math.max(max, row.totalTokens ?? 0), 0);
}

export function unknownNote(totals: TokenUsageTotals): string | null {
  if (totals.unknownTurns === 0) {
    return null;
  }
  const turns = totals.unknownTurns === 1 ? '1 turn' : `${totals.unknownTurns} turns`;
  return `${turns} of ${totals.turns} came from a provider that reports no usage: their tokens are unknown and not in these sums.`;
}

const byKey: Record<UsageSortKey, (a: TokenUsageSession, b: TokenUsageSession) => number> = {
  golem: (a, b) => a.golemName.localeCompare(b.golemName),
  title: (a, b) => a.title.localeCompare(b.title),
  provider: (a, b) =>
    `${a.provider} ${a.model ?? ''}`.localeCompare(`${b.provider} ${b.model ?? ''}`),
  tokens: (a, b) => (a.totalTokens ?? -1) - (b.totalTokens ?? -1),
  date: (a, b) => a.lastAt.localeCompare(b.lastAt),
};

export function sortSessions(
  sessions: readonly TokenUsageSession[],
  sort: UsageSort,
): TokenUsageSession[] {
  const compare = byKey[sort.key];
  return [...sessions].sort((a, b) => {
    if (sort.key === 'tokens' && (a.totalTokens === null) !== (b.totalTokens === null)) {
      return a.totalTokens === null ? 1 : -1;
    }
    const order = compare(a, b);
    return sort.descending ? -order : order;
  });
}

export function nextSort(current: UsageSort, key: UsageSortKey): UsageSort {
  if (current.key === key) {
    return { key, descending: !current.descending };
  }
  return { key, descending: key === 'tokens' || key === 'date' };
}

export function sortArrow(sort: UsageSort, key: UsageSortKey): string {
  if (sort.key !== key) {
    return '';
  }
  return sort.descending ? '↓' : '↑';
}

export function kindLabel(kind: TokenUsageSession['kind']): string {
  switch (kind) {
    case 'chat':
      return 'Chat';
    case 'session':
      return translate('Session');
    case 'routine':
      return translate('Routine');
    case 'asked':
      return translate('Asked');
    case 'channel':
      return translate('Channel');
    case 'other':
      return translate('Other');
  }
}

export const sessionSorts: readonly { readonly key: UsageSortKey; readonly label: string }[] = [
  {
    key: 'tokens',
    get label() {
      return translate('Tokens');
    },
  },
  {
    key: 'date',
    get label() {
      return translate('Last turn');
    },
  },
  {
    key: 'golem',
    get label() {
      return translate('Agent');
    },
  },
  {
    key: 'title',
    get label() {
      return translate('Session');
    },
  },
  {
    key: 'provider',
    get label() {
      return translate('Provider');
    },
  },
];

export function sessionId(session: Pick<TokenUsageSession, 'botId' | 'key'>): string {
  return `${session.botId}-${session.key}`.replace(/[^A-Za-z0-9_-]/g, '_');
}

export function toggleSession(open: string | null, id: string): string | null {
  return open === id ? null : id;
}

export function sessionLine(session: TokenUsageSession): string {
  return `${session.golemName} · ${shortDate(session.lastAt)}`;
}

export type SessionFact = {
  readonly provider?: boolean;
  readonly label: string;
  readonly value: string;
  readonly title?: string;
};

export function sessionFacts(
  session: TokenUsageSession,
  periodTotal: number | null,
): SessionFact[] {
  const count = (label: string, value: number | null): SessionFact => ({
    label,
    value: formatTokens(value),
    title: exactTokens(value),
  });
  const turns =
    session.unknownTurns === 0
      ? String(session.turns)
      : `${session.turns} (${session.unknownTurns} unknown)`;
  const facts: SessionFact[] = [
    { label: translate('Agent'), value: session.golemName },
    { label: translate('Provider'), value: session.provider, provider: true },
    { label: translate('Model'), value: session.model ?? '—' },
    count(translate('Total'), session.totalTokens),
    count(translate('Input'), session.inputTokens),
    count(translate('Output'), session.outputTokens),
    count(translate('Cache read'), session.cacheReadTokens),
    count(translate('Cache write'), session.cacheWriteTokens),
    { label: translate('Turns'), value: turns },
    { label: translate('First turn'), value: shortDate(session.firstAt) },
    { label: translate('Last turn'), value: shortDate(session.lastAt) },
  ];
  const share = periodShare(session.totalTokens, periodTotal);
  if (share !== null) {
    facts.splice(4, 0, { label: translate('Of the period'), value: share });
  }
  return facts;
}

export function periodShare(count: number | null, total: number | null): string | null {
  if (count === null || total === null || total <= 0) {
    return null;
  }
  const percent = (count / total) * 100;
  return percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`;
}

const dateFormat = computed(
  () =>
    new Intl.DateTimeFormat(locale(), {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }),
);

export function shortDate(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : dateFormat().format(at);
}
