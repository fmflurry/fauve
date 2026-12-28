import {
  parseUsageRecordsQuery,
  parseUsageSummaryQuery,
  type UsageRecordPage,
  type UsageSummary,
} from '@fauve/shared/usage';
import type { UsageStore } from './usage-store.js';

export type UsageRouteContext = {
  readonly store: Pick<UsageStore, 'usageRecords' | 'usageSummary'>;
  readonly method: string;
  readonly path: string;
  readonly params: URLSearchParams;
  readonly now: () => Date;
  readonly write: (status: number, body: UsageSummary | UsageRecordPage | ApiError) => void;
};

type ApiError = { readonly error: { readonly code: string; readonly message: string } };

const invalidQuery: ApiError = {
  error: {
    code: 'invalid_usage_query',
    message: 'The usage query is invalid: check from, to, groupBy, trigger, limit, and cursor',
  },
};

export function usageRoutes(context: UsageRouteContext): boolean {
  const { method, path, params, write } = context;
  if (method !== 'GET') {
    return false;
  }
  if (path === '/v1/usage/summary') {
    const query = parseUsageSummaryQuery(params, context.now());
    write(
      query.success ? 200 : 400,
      query.success ? context.store.usageSummary(query.data) : invalidQuery,
    );
    return true;
  }
  if (path === '/v1/usage/records') {
    const query = parseUsageRecordsQuery(params, context.now());
    const page = query.success ? context.store.usageRecords(query.data) : null;
    write(page === null ? 400 : 200, page ?? invalidQuery);
    return true;
  }
  return false;
}
