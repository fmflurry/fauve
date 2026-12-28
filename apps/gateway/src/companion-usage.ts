import { usageGolemIdsSchema } from '@fauve/shared';
import {
  cacheHitOf,
  type TokenUsageHour,
  type TokenUsageSession,
  type TokenUsageTotals,
} from '@fauve/shared/token-usage';
import type { BotStore } from './store.js';
import { tokenUsageReport, tokenUsageScope, tokenUsageSessionPage } from './token-usage.js';

type Query = Record<string, unknown>;
export const usageGuide =
  'Settings > Usage. query: period 7d|30d|all (default 30d), type all|sessions|routines (sessions excludes only routines), golems [IDs or self] (default all), timeZone IANA (default gateway). Use saved device type, golems and zone when available. view summary|days|day (day YYYY-MM-DD)|providers|kinds|golems|hours|sessions. Page with offset and limit 1–10. sessions also takes q, provider, since ISO, sort tokens|date|golem|title|provider, order asc|desc, upTo (previous snapshot). Search and title sort require a private scope and empty vault.';
const interpretation =
  'Compare equal windows, coverage, turns and tokens per measured turn. Inspect peaks with view day. Tell the owner which filters and time zone you used. Partial boundary days, sparse history and null counts limit conclusions. Unknown turns have no measurements, other turns can be partially measured. Total includes input, output, cache reads and writes. Cache hit is reads / (input + reads + writes). No normal threshold, billing, quota or proof of cause.';

function perTurn(t: TokenUsageTotals) {
  const known = t.turns - t.unknownTurns;
  return known && t.totalTokens !== null ? t.totalTokens / known : null;
}

function localDays(hours: readonly TokenUsageHour[], format: Intl.DateTimeFormat) {
  const days = new Map<
    string,
    {
      day: string;
      turns: number;
      unknownTurns: number;
      totalTokens: number | null;
      firstHour: string;
      lastHour: string;
    }
  >();
  for (const hour of hours) {
    const day = format.format(new Date(hour.hour + ':00:00Z'));
    const row = days.get(day) ?? {
      day,
      turns: 0,
      unknownTurns: 0,
      totalTokens: null,
      firstHour: hour.hour,
      lastHour: hour.hour,
    };
    row.lastHour = hour.hour;
    row.turns += hour.turns;
    row.unknownTurns += hour.unknownTurns;
    if (hour.totalTokens !== null) row.totalTokens = (row.totalTokens ?? 0) + hour.totalTokens;
    days.set(day, row);
  }
  return [...days.values()];
}

function visibleSession(store: BotStore, session: TokenUsageSession) {
  if (store.getBot(session.botId) && !store.golemShared(session.botId)) return session;
  const { title: _title, key: _key, ...metrics } = session;
  return metrics;
}

const common = ['period', 'type', 'golems', 'timeZone', 'view'];
const sessionKeys = ['q', 'provider', 'since', 'sort', 'order', 'upTo'];

export function appUsage(store: BotStore, botId: string, query: Query, now: Date) {
  const {
    view = 'summary',
    period = '30d',
    type = 'all',
    golems = [],
    timeZone,
    offset = 0,
    limit = 5,
  } = query;
  const sessionList = view === 'sessions';
  const paging = ['days', 'hours', 'providers', 'kinds', 'golems', 'sessions'].includes(
    String(view),
  );
  const keys = [
    ...common,
    ...(paging ? ['offset', 'limit'] : []),
    ...(sessionList ? sessionKeys : []),
    ...(view === 'day' ? ['day'] : []),
  ];
  if (
    Object.keys(query).some((k) => !keys.includes(k)) ||
    typeof view !== 'string' ||
    typeof period !== 'string' ||
    typeof type !== 'string' ||
    (timeZone !== undefined && (typeof timeZone !== 'string' || timeZone.length > 80)) ||
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 10 ||
    !Array.isArray(golems)
  )
    return null;
  const format = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  });
  const params = new URLSearchParams({ period, type });
  // Keep the dashboard scope intact when a selected golem has since been deleted.
  const selected = usageGolemIdsSchema.safeParse(
    golems.map((name) => (name === 'self' ? botId : name)),
  );
  if (!selected.success) return null;
  for (const id of selected.data) params.append('golem', id);
  const filters = {
    period,
    type,
    golems: params.getAll('golem'),
    timeZone: format.resolvedOptions().timeZone,
  };
  if (sessionList) {
    // A match count or title order alone can disclose words in a member's chat.
    if (query['q'] || query['sort'] === 'title') {
      const ids = filters.golems.length ? filters.golems : store.listBots().map((b) => b.id);
      if (
        store.listSecrets().length ||
        ids.some((id) => !store.getBot(id) || store.golemShared(id))
      )
        return null;
    }
    params.set('offset', String(offset));
    params.set('limit', String(limit));
    for (const key of sessionKeys) {
      const value = query[key];
      if (value === undefined) continue;
      if (key === 'upTo' ? !Number.isSafeInteger(value) : typeof value !== 'string') return null;
      params.set(key, String(value));
    }
    const page = tokenUsageSessionPage(store, params, now);
    return (
      page && { ...page, filters, sessions: page.sessions.map((s) => visibleSession(store, s)) }
    );
  }
  const scope = tokenUsageScope(params);
  const report = tokenUsageReport(store, period, now, params);
  if (!report || !scope) return null;
  const { from, to, totals, sessionCount, byKind, byProvider, hourly } = report;
  const window = { ...filters, from, to };
  const page = (rows: readonly unknown[]) => {
    return {
      ...window,
      offset,
      total: rows.length,
      [String(view)]: rows.slice(offset, offset + limit),
    };
  };
  switch (view) {
    case 'providers':
      return page(byProvider);
    case 'kinds':
      return page(byKind);
    case 'golems':
      return page(
        report.byGolem.filter((g) => !filters.golems.length || filters.golems.includes(g.botId)),
      );
    case 'hours':
      return { ...page(hourly), clock: 'UTC' };
  }
  const days = localDays(hourly, format);
  if (view === 'days')
    return {
      ...page(days),
      coverage: 'Days with recorded turns only. firstHour and lastHour are UTC.',
    };
  if (view === 'day') {
    const match = days.find((d) => d.day === query['day']);
    if (!match) return null;
    const start = match.firstHour + ':00:00.000Z';
    const end = new Date(Date.parse(match.lastHour + ':00:00Z') + 3600000);
    const result = store.tokenUsage(
      from && from > start ? from : start,
      new Date(Math.min(now.getTime() + 1, end.getTime())).toISOString(),
      scope,
    );
    return {
      ...window,
      day: match.day,
      totals: result.totals,
      cacheHit: cacheHitOf(result.totals),
      sessionCount: result.sessionCount,
      byKind: result.byKind,
      topProviders: result.byProvider.slice(0, 5),
      topSessions: result.sessions.slice(0, 4).map((s) => visibleSession(store, s)),
    };
  }
  if (view !== 'summary') return null;
  const priorStart = from && new Date(2 * Date.parse(from) - now.getTime()).toISOString();
  const previous = priorStart && from && store.tokenUsage(priorStart, from, scope).totals;
  return {
    ...window,
    totals,
    sessionCount,
    cacheHit: cacheHitOf(totals),
    tokensPerMeasuredTurn: perTurn(totals),
    previous: previous && {
      from: priorStart,
      untilExclusive: from,
      totals: previous,
      cacheHit: cacheHitOf(previous),
      tokensPerMeasuredTurn: perTurn(previous),
    },
    daysWithTurns: days.length,
    peaks: days
      .filter((d) => d.totalTokens !== null)
      .sort((a, b) => (b.totalTokens ?? 0) - (a.totalTokens ?? 0))
      .slice(0, 3),
    byKind,
    topProviders: byProvider.slice(0, 4),
    interpretation,
    guide: usageGuide,
  };
}
