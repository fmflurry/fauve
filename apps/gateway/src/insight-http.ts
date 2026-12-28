import {
  followUpCommand,
  type FollowUpView,
  parseRecapSince,
  parseRestoreRequest,
  parseSearchQuery,
  type BackupState,
  type Recap,
  type SearchResult,
} from '@fauve/shared';
import type { MemberAccess } from './authorization.js';
import type { BackupRefusal, Backups } from './backups.js';
import type { MessageSearch } from './message-search.js';
import type { BotStore } from './store.js';

type ApiError = { readonly error: { readonly code: string; readonly message: string } };
type Body = { ok: true; value: unknown } | { ok: false; status: number; error: ApiError };

export type InsightRouteContext = {
  readonly method: string;
  readonly path: string;
  readonly params: URLSearchParams;
  readonly access: MemberAccess;
  readonly foreign: boolean;
  readonly now: Date;
  readonly store: Pick<BotStore, 'recap' | 'followUps'>;
  readonly search: MessageSearch | undefined;
  readonly backups: Backups | undefined;
  readonly read: () => Promise<Body>;
  readonly write: (
    status: number,
    body: FollowUpView | BackupState | Recap | SearchResult | ApiError,
  ) => void;
};

const recapMaxMs = 30 * 86_400_000;
const problem = (code: string, message: string): ApiError => ({ error: { code, message } });

const refusals: Record<BackupRefusal, readonly [number, ApiError]> = {
  busy: [409, problem('backup_running', 'A backup is already running')],
  limit: [409, problem('backup_limit', 'Delete a manual backup before you make another one')],
  not_found: [404, problem('backup_not_found', 'This backup no longer exists')],
  restoring: [409, problem('backup_restoring', 'This backup is waiting to be restored')],
};

function visibleGolems(access: MemberAccess): ReadonlySet<string> | null {
  if (access.owner) {
    return null;
  }
  return access.permissions.has('golems.chat') ? access.golemIds : new Set();
}

export async function insightRoutes(context: InsightRouteContext): Promise<boolean> {
  const { method, path, params, access, write } = context;
  if (path === '/v1/follow-ups' && (method === 'GET' || method === 'POST')) {
    if (!access.owner || context.foreign) {
      write(403, problem('forbidden', 'Follow-ups are private to the owner'));
      return true;
    }
    const follow = context.store.followUps;
    if (method === 'POST') {
      const body = await context.read();
      if (!body.ok) {
        write(body.status, body.error);
        return true;
      }
      const parsed = followUpCommand.safeParse(body.value);
      if (!parsed.success) {
        write(400, problem('invalid_follow_up', 'Check the follow-up details'));
        return true;
      }
      if (!follow.edit(parsed.data, context.now)) {
        write(409, problem('stale_follow_up', 'Refresh the item and check the schedule'));
        return true;
      }
    }
    write(200, follow.view(context.now));
    return true;
  }
  if (path === '/v1/search' && method === 'GET') {
    const query = parseSearchQuery(params.get('q'));
    if (!query.success) {
      write(400, problem('invalid_search', 'Type at least two characters'));
      return true;
    }
    if (context.search === undefined) {
      write(503, problem('search_unavailable', 'This server cannot search'));
      return true;
    }
    const golems = visibleGolems(access);
    try {
      write(200, await context.search.find(query.data, golems === null ? null : [...golems]));
    } catch {
      write(503, problem('search_failed', 'The search did not finish. Try again.'));
    }
    return true;
  }
  if (path === '/v1/recap' && method === 'GET') {
    const since = parseRecapSince(params.get('since'));
    if (!since.success) {
      write(400, problem('invalid_since', 'since must be an ISO date'));
      return true;
    }
    const earliest = context.now.getTime() - recapMaxMs;
    const from = new Date(Math.max(Date.parse(since.data), earliest)).toISOString();
    write(200, context.store.recap(from, context.now.toISOString(), visibleGolems(access)));
    return true;
  }
  if (path === '/v1/backups' || path.startsWith('/v1/backups/')) {
    await backupRoutes(context);
    return true;
  }
  return false;
}

async function backupRoutes(context: InsightRouteContext): Promise<void> {
  const { method, path, access, backups, write } = context;
  if (!access.owner || context.foreign) {
    write(403, problem('forbidden', "Only this server's owner manages backups"));
    return;
  }
  if (backups === undefined) {
    write(503, problem('backups_unavailable', 'This server makes no backups'));
    return;
  }
  const answer = (refusal: BackupRefusal | null, status = 200): void => {
    if (refusal === null) {
      write(status, backups.state());
    } else {
      write(...refusals[refusal]);
    }
  };
  if (path === '/v1/backups' && method === 'GET') {
    answer(null);
  } else if (path === '/v1/backups' && method === 'POST') {
    answer(backups.start(), 202);
  } else if (path === '/v1/backups/restore' && method === 'PUT') {
    const body = await context.read();
    const request = body.ok ? parseRestoreRequest(body.value) : null;
    if (!body.ok) {
      write(body.status, body.error);
    } else if (!request?.success) {
      write(400, problem('invalid_backup', 'Choose a backup to restore'));
    } else {
      answer(backups.restore(request.data.id));
    }
  } else if (path === '/v1/backups/restore' && method === 'DELETE') {
    backups.cancelRestore();
    answer(null);
  } else if (method === 'DELETE') {
    answer(backups.remove(path.slice('/v1/backups/'.length)));
  } else {
    write(404, problem('not_found', 'Not found'));
  }
}
