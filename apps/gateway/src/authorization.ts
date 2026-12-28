import type { MemberPermission } from '@fauve/shared';

export type MemberAccess = {
  readonly memberId: string;
  readonly owner: boolean;
  readonly permissions: ReadonlySet<MemberPermission>;
  readonly golemIds: ReadonlySet<string>;
};

export type RouteVerdict = { ok: true } | { ok: false; status: 403 | 404 };

type Need = 'open' | MemberPermission;

type Rule = {
  readonly method: string;
  readonly pattern: RegExp;
  readonly need: Need;
  readonly golem?: true;
};

const id = '([^/]+)';
const bot = `^\\/v1\\/bots\\/${id}`;

function rule(method: string, source: string, need: Need, golem?: true): Rule {
  return { method, pattern: new RegExp(`${source}$`), need, ...(golem ? { golem } : {}) };
}

const rules: readonly Rule[] = [
  rule('GET', '^\\/health', 'open'),
  rule('GET', '^\\/v1\\/me', 'open'),
  rule('GET', '^\\/v1\\/settings', 'open'),
  rule('GET', '^\\/v1\\/models', 'open'),
  rule('GET', '^\\/v1\\/agents', 'open'),
  rule('GET', '^\\/v1\\/agents\\/versions', 'open'),
  rule('GET', '^\\/v1\\/voice', 'open'),
  rule('GET', '^\\/v1\\/voice\\/kokoro', 'open'),
  rule('GET', '^\\/v1\\/sections', 'open'),
  rule('GET', '^\\/v1\\/events', 'open'),
  rule('GET', '^\\/v1\\/bots', 'open'),
  rule('GET', '^\\/v1\\/approvals', 'open'),
  rule('GET', '^\\/v1\\/search', 'golems.chat'),
  rule('GET', '^\\/v1\\/recap', 'golems.chat'),
  rule('POST', `^\\/v1\\/devices\\/${id}\\/heartbeat`, 'open'),
  rule('GET', `^\\/v1\\/devices\\/${id}\\/commands`, 'open'),
  rule('POST', `^\\/v1\\/devices\\/${id}\\/commands\\/${id}`, 'open'),
  rule('GET', '^\\/v1\\/computers', 'open'),
  rule('POST', `^\\/v1\\/computers\\/${id}\\/poll`, 'open'),
  rule('POST', `^\\/v1\\/computers\\/${id}\\/commands\\/${id}`, 'open'),
  rule('DELETE', `^\\/v1\\/computers\\/${id}`, 'open'),
  rule('GET', '^\\/v1\\/push\\/key', 'open'),
  rule('POST', '^\\/v1\\/push\\/subscriptions', 'open'),

  rule('POST', `^\\/v1\\/computers\\/${id}\\/actions`, 'computers.control'),
  rule('POST', `^\\/v1\\/agents\\/${id}\\/install`, 'agents.manage'),

  rule('POST', '^\\/v1\\/voice\\/warm', 'golems.chat'),
  rule('POST', `${bot}/companion`, 'golems.chat', true),
  rule('POST', '^\\/v1\\/voice\\/transcribe', 'golems.chat'),
  rule('POST', '^\\/v1\\/voice\\/synthesize', 'golems.chat'),
  rule('POST', `^\\/v1\\/approvals\\/${id}`, 'golems.chat'),
  rule('GET', `^\\/v1\\/approvals\\/${id}\\/audit`, 'golems.chat'),
  rule('GET', '^\\/v1\\/screenshots\\/([^/]+)', 'golems.chat'),
  rule('GET', bot, 'golems.chat', true),
  rule('GET', `${bot}\\/messages`, 'golems.chat', true),
  rule('POST', `${bot}\\/messages`, 'golems.chat', true),
  rule('POST', `${bot}\\/steer`, 'golems.chat', true),
  rule('GET', `${bot}\\/sessions`, 'golems.chat', true),
  rule('PATCH', `${bot}\\/sessions\\/${id}`, 'golems.chat', true),
  rule('DELETE', `${bot}\\/sessions\\/${id}\\/archive`, 'golems.chat', true),
  rule('POST', `${bot}\\/messages\\/${id}\\/route`, 'golems.chat', true),
  rule('GET', `${bot}\\/turns`, 'golems.chat', true),
  rule('POST', `${bot}\\/turns\\/${id}\\/stop`, 'golems.chat', true),
  rule('GET', `${bot}\\/computer-control`, 'golems.chat', true),
  rule('POST', `${bot}\\/computer-control\\/stop`, 'golems.chat', true),
  rule('GET', `${bot}\\/context`, 'golems.chat', true),
  rule('PATCH', `${bot}\\/messages\\/${id}`, 'golems.chat', true),
  rule('GET', `${bot}\\/models`, 'golems.chat', true),
  rule('GET', `${bot}\\/routines`, 'golems.chat', true),
  rule('GET', `${bot}\\/memory`, 'golems.chat', true),
  rule('GET', `${bot}\\/workspace`, 'golems.chat', true),
  rule('GET', `${bot}\\/workspace\\/file`, 'golems.chat', true),
  rule('GET', `${bot}\\/skills`, 'golems.chat', true),
  rule('GET', `${bot}\\/mcp-servers`, 'golems.chat', true),

  rule('PATCH', bot, 'golems.configure', true),
  rule('POST', `${bot}\\/context\\/compact`, 'golems.configure', true),
  rule('DELETE', `${bot}\\/messages\\/${id}`, 'golems.configure', true),
  rule('POST', `${bot}\\/routines`, 'golems.configure', true),
  rule('PATCH', `${bot}\\/routines\\/${id}`, 'golems.configure', true),
  rule('DELETE', `${bot}\\/routines\\/${id}`, 'golems.configure', true),
  rule('POST', `${bot}\\/routines\\/${id}\\/secret`, 'golems.configure', true),
  rule('PUT', `${bot}\\/memory`, 'golems.configure', true),
  rule('PUT', `${bot}\\/workspace\\/file`, 'golems.configure', true),
  rule('DELETE', `${bot}\\/workspace\\/file`, 'golems.configure', true),
  rule('PUT', `${bot}\\/skills\\/${id}`, 'golems.configure', true),
  rule('DELETE', `${bot}\\/skills\\/${id}`, 'golems.configure', true),
  rule('PUT', `${bot}\\/mcp-servers\\/${id}`, 'golems.configure', true),
  rule('DELETE', `${bot}\\/mcp-servers\\/${id}`, 'golems.configure', true),
  rule('POST', `${bot}\\/mcp-servers\\/${id}\\/sign-in`, 'golems.configure', true),
  rule('DELETE', `${bot}\\/mcp-servers\\/${id}\\/sign-in`, 'golems.configure', true),
  rule('POST', `${bot}\\/mcp-servers\\/${id}\\/sign-in\\/complete`, 'golems.configure', true),
  rule('GET', `${bot}\\/browser`, 'golems.configure', true),
  rule('GET', `${bot}\\/browser\\/live`, 'golems.configure', true),
  rule('GET', `${bot}\\/browser\\/card`, 'golems.configure', true),
  rule('POST', `${bot}\\/browser\\/(?:takeover|release|input|copy|open)`, 'golems.configure', true),
];

function decoded(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function authorizeRoute(access: MemberAccess, method: string, path: string): RouteVerdict {
  if (access.owner) {
    return { ok: true };
  }
  for (const candidate of rules) {
    if (candidate.method !== method) {
      continue;
    }
    const match = path.match(candidate.pattern);
    if (match === null) {
      continue;
    }
    if (candidate.golem) {
      const golemId = decoded(match[1]);
      if (golemId === null || !access.golemIds.has(golemId)) {
        return { ok: false, status: 404 };
      }
    }
    if (candidate.need === 'open' || access.permissions.has(candidate.need)) {
      return { ok: true };
    }
    return { ok: false, status: 403 };
  }
  return { ok: false, status: 403 };
}

export function seesGolem(access: MemberAccess, golemId: string): boolean {
  return access.owner || (access.permissions.has('golems.chat') && access.golemIds.has(golemId));
}
