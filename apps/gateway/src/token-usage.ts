import {
  isTokenUsagePeriod,
  isTokenUsageSessionSort,
  isTokenUsageType,
  tokenUsageFilterGolemsMax,
  tokenUsagePeriodStart,
  tokenUsageTypeKinds,
  tokenUsageSessionPageMax,
  type TokenUsageKind,
  type TokenUsageReport,
  type TokenUsageSessionPage,
} from '@fauve/shared/token-usage';
import type { TurnUsage } from './echo-provider.js';
import { withoutOriginLine } from './echo-provider.js';
import { redactOwnerMessage } from './owner-secrets.js';
import { printable } from './printable.js';
import type { BotStore } from './store.js';
import type { TokenUsageRecord, TokenUsageScope, TokenUsageStore } from './token-usage-store.js';

export const usageTitleMaxLength = 60;

export type UsageTurn = {
  readonly botId: string;
  readonly golemName: string;
  readonly requestId: string;
  readonly content: string;
  readonly routine?: boolean;
  readonly routineName?: string;
  readonly askedBy?: string;
  readonly channel?: boolean;
  readonly reaction?: boolean;
  readonly wake?: boolean;
  readonly session?: { readonly id: string; readonly title: string } | null;
  readonly agentSessionId?: string | null;
  readonly provider: string;
  readonly model: string | null;
};

export function usageKind(turn: UsageTurn): TokenUsageKind {
  if (turn.channel === true) {
    return 'channel';
  }
  if (turn.askedBy !== undefined) {
    return 'asked';
  }
  if (turn.reaction === true || turn.wake === true) {
    return 'other';
  }
  if (turn.routine === true) {
    return 'routine';
  }
  return turn.session != null ? 'session' : 'chat';
}

export function shortTitle(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map((part) => printable(part).trim())
    .find((part) => part.length > 0);
  if (line === undefined) {
    return '';
  }
  const flat = line.replace(/\s+/g, ' ');
  return flat.length <= usageTitleMaxLength
    ? flat
    : `${flat.slice(0, usageTitleMaxLength - 1).trimEnd()}…`;
}

function keyAndTitle(
  store: Pick<BotStore, 'redactableSecretsFor'>,
  turn: UsageTurn,
  kind: TokenUsageKind,
): { readonly sessionKey: string; readonly title: string } {
  switch (kind) {
    case 'session':
      return {
        sessionKey: `session:${turn.session?.id ?? turn.requestId}`,
        title: shortTitle(turn.session?.title ?? '') || 'Untitled session',
      };
    case 'routine':
      return {
        sessionKey: `routine:${turn.requestId}`,
        title: shortTitle(turn.routineName ?? '') || 'Routine run',
      };
    case 'asked':
      return {
        sessionKey: `asked:${turn.requestId}`,
        title: `Asked by ${shortTitle(turn.askedBy ?? '') || 'another agent'}`,
      };
    case 'channel':
      return { sessionKey: `channel:${turn.requestId}`, title: 'Channel turn' };
    case 'other':
      return {
        sessionKey: `other:${turn.requestId}`,
        title: turn.wake === true ? 'Background work finished' : 'Reaction',
      };
    case 'chat': {
      const words = redactOwnerMessage(store, turn.botId, withoutOriginLine(turn.content));
      return {
        sessionKey:
          turn.agentSessionId != null ? `agent:${turn.agentSessionId}` : `chat:${turn.botId}`,
        title: shortTitle(words) || 'Chat',
      };
    }
  }
}

export function usageRecord(
  store: Pick<BotStore, 'redactableSecretsFor'>,
  turn: UsageTurn,
  usage: TurnUsage | null,
  at: string,
): TokenUsageRecord {
  const kind = usageKind(turn);
  return {
    at,
    botId: turn.botId,
    golemName: turn.golemName,
    provider: turn.provider,
    model: turn.model,
    kind,
    ...keyAndTitle(store, turn, kind),
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
    cacheReadTokens: usage?.cacheReadTokens ?? null,
    cacheWriteTokens: usage?.cacheWriteTokens ?? null,
  };
}

const idMaxLength = 200;

export function tokenUsageScope(params: URLSearchParams): TokenUsageScope | undefined {
  const type = params.get('type') ?? 'all';
  const golems = [...new Set(params.getAll('golem'))];
  if (
    !isTokenUsageType(type) ||
    golems.length > tokenUsageFilterGolemsMax ||
    golems.some((golem) => golem.length === 0 || golem.length > idMaxLength)
  ) {
    return undefined;
  }
  return { kinds: tokenUsageTypeKinds(type), botIds: golems };
}

export function tokenUsageReport(
  store: Pick<BotStore, 'tokenUsage'>,
  period: unknown,
  now: Date,
  params: URLSearchParams = new URLSearchParams(),
): TokenUsageReport | null {
  const chosen = period === null || period === undefined ? '30d' : period;
  const scope = tokenUsageScope(params);
  if (!isTokenUsagePeriod(chosen) || scope === undefined) {
    return null;
  }
  const from = tokenUsagePeriodStart(chosen, now);
  const to = new Date(now.getTime() + 1).toISOString();
  const aggregates = store.tokenUsage(from, to, scope);
  return {
    period: chosen,
    from,
    to: now.toISOString(),
    totals: aggregates.totals,
    byProvider: [...aggregates.byProvider],
    byGolem: [...aggregates.byGolem],
    sessions: [...aggregates.sessions],
    daily: [...aggregates.daily],
    hourly: [...aggregates.hourly],
    byKind: [...aggregates.byKind],
    sessionCount: aggregates.sessionCount,
  };
}

const searchMaxLength = 100;

function whole(value: string | null, fallback: number, max: number): number | null {
  if (value === null) {
    return fallback;
  }
  if (!/^\d{1,9}$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return parsed > max ? null : parsed;
}

function optionalId(value: string | null): string | null | undefined {
  if (value === null) {
    return null;
  }
  return value.length === 0 || value.length > idMaxLength ? undefined : value;
}

export function tokenUsageSessionPage(
  store: Pick<TokenUsageStore, 'tokenUsageSessions'>,
  params: URLSearchParams,
  now: Date,
): TokenUsageSessionPage | null {
  const period = params.get('period') ?? '30d';
  const sort = params.get('sort') ?? 'tokens';
  const order = params.get('order') ?? (sort === 'tokens' || sort === 'date' ? 'desc' : 'asc');
  const offset = whole(params.get('offset'), 0, 1_000_000_000);
  const limit = whole(params.get('limit'), 100, tokenUsageSessionPageMax);
  const since = params.get('since');
  const search = params.get('q') ?? '';
  const scope = tokenUsageScope(params);
  const provider = optionalId(params.get('provider'));
  const upToParam = params.get('upTo');
  const upTo = upToParam === null ? null : whole(upToParam, 0, Number.MAX_SAFE_INTEGER);
  if (
    !isTokenUsagePeriod(period) ||
    !isTokenUsageSessionSort(sort) ||
    (order !== 'asc' && order !== 'desc') ||
    offset === null ||
    limit === null ||
    (upTo === null && upToParam !== null) ||
    limit === 0 ||
    search.length > searchMaxLength ||
    scope === undefined ||
    provider === undefined
  ) {
    return null;
  }
  let from = tokenUsagePeriodStart(period, now);
  if (since !== null) {
    const at = new Date(since);
    if (Number.isNaN(at.getTime())) {
      return null;
    }
    const iso = at.toISOString();
    from = from === null || iso > from ? iso : from;
  }
  const to = new Date(now.getTime() + 1).toISOString();
  const rows = store.tokenUsageSessions({
    from,
    to,
    sort,
    descending: order === 'desc',
    offset,
    limit,
    search,
    kinds: scope.kinds,
    botIds: scope.botIds,
    provider,
    upTo,
    scope: `${period}|${since ?? ''}`,
  });
  return {
    period,
    total: rows.total,
    offset,
    snapshot: rows.snapshot,
    sessions: [...rows.sessions],
  };
}
