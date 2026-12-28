import {
  grantsHostAccess,
  memberPermissions,
  parseCreateMemberRequest,
  parseMemberPairingRequest,
  parseUpdateMemberRequest,
  type Me,
} from '@fauve/shared';
import type { MemberAccess } from './authorization.js';
import { newPairingCode } from './device-crypto.js';
import type { BotStore } from './store.js';

type ApiError = { readonly error: { readonly code: string; readonly message: string } };

type JsonBody = { ok: true; value: unknown } | { ok: false; status: number; error: ApiError };

export type MembersHttp = {
  readonly store: BotStore;
  readonly method: string;
  readonly path: string;
  readonly deviceId: string;
  readonly hostDevice: boolean;
  read(): Promise<JsonBody>;
  write(status: number, body: unknown): void;
  now(): Date;
  newId(): string;
  log?: (line: string) => void;
};

const pairingLifetimeMs = 10 * 60 * 1000;

const memberNotFound: ApiError = { error: { code: 'not_found', message: 'Member not found' } };
const invalidMember: ApiError = {
  error: { code: 'invalid_request', message: 'The member request is invalid' },
};
const ownerProtected: ApiError = {
  error: { code: 'owner_protected', message: "The owner's rights cannot change" },
};
const unknownGolem: ApiError = {
  error: { code: 'unknown_golem', message: 'A shared golem does not exist' },
};
const unshareableGolem: ApiError = {
  error: { code: 'unshareable_golem', message: 'Medic and your companion golem cannot be shared' },
};
const hostAccessUnacknowledged: ApiError = {
  error: {
    code: 'host_access_unacknowledged',
    message: "This gives the member the owner's shell on the host; confirm it to grant it",
  },
};
const hostOnly: ApiError = { error: { code: 'host_only', message: 'Only the host can do that' } };
const memberDisabled: ApiError = {
  error: { code: 'member_disabled', message: 'Enable the member before pairing a device' },
};

export function me(
  access: MemberAccess,
  store: BotStore,
  deviceId: string,
  hostDevice: boolean,
): Me {
  const member = store.getMember(access.memberId);
  return {
    member: { id: access.memberId, name: member?.name ?? 'Owner', owner: access.owner },
    deviceId,
    hostDevice,
    permissions: memberPermissions.filter((permission) => access.permissions.has(permission)),
  };
}

export async function memberRoutes(http: MembersHttp): Promise<boolean> {
  const { method, path } = http;
  if (path === '/v1/members') {
    if (method === 'GET') {
      http.write(200, { members: http.store.listMembers() });
      return true;
    }
    if (method === 'POST') {
      await createMember(http);
      return true;
    }
    return false;
  }
  const pairing = path.match(/^\/v1\/members\/([^/]+)\/pairing$/);
  if (pairing !== null && method === 'POST') {
    await pairMemberDevice(http, decode(pairing[1]));
    return true;
  }
  const one = path.match(/^\/v1\/members\/([^/]+)$/);
  if (one === null) {
    return false;
  }
  const id = decode(one[1]);
  if (method === 'PATCH') {
    await updateMember(http, id);
    return true;
  }
  if (method === 'DELETE') {
    deleteMember(http, id);
    return true;
  }
  return false;
}

function decode(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? '');
  } catch {
    return '';
  }
}

async function createMember(http: MembersHttp): Promise<void> {
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const parsed = parseCreateMemberRequest(body.value);
  if (!parsed.success) {
    http.write(400, invalidMember);
    return;
  }
  const member = http.store.createMember({
    id: http.newId(),
    name: parsed.data.name,
    createdAt: http.now().toISOString(),
  });
  http.log?.(`members: created ${member.id} by device ${http.deviceId}`);
  http.write(201, member);
}

async function updateMember(http: MembersHttp, id: string): Promise<void> {
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const parsed = parseUpdateMemberRequest(body.value);
  if (!parsed.success) {
    http.write(400, invalidMember);
    return;
  }
  const current = http.store.getMember(id);
  if (current === null) {
    http.write(404, memberNotFound);
    return;
  }
  const patch = parsed.data;
  if (!current.owner) {
    const after = {
      permissions: patch.permissions ?? current.permissions,
      golemIds: patch.golemIds ?? current.golemIds,
    };
    if (grantsHostAccess(current, after) && patch.acknowledgeHostAccess !== true) {
      http.write(409, hostAccessUnacknowledged);
      return;
    }
  }
  const updated = http.store.updateMember(id, {
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.permissions === undefined ? {} : { permissions: patch.permissions }),
    ...(patch.golemIds === undefined ? {} : { golemIds: patch.golemIds }),
    ...(patch.disabled === undefined
      ? {}
      : { disabledAt: patch.disabled ? http.now().toISOString() : null }),
  });
  if (updated === null) {
    http.write(404, memberNotFound);
    return;
  }
  if (updated === 'owner') {
    http.write(403, ownerProtected);
    return;
  }
  if (updated === 'unknown_golem') {
    http.write(400, unknownGolem);
    return;
  }
  if (updated === 'unshareable_golem') {
    http.write(400, unshareableGolem);
    return;
  }
  http.log?.(
    `members: updated ${id} by device ${http.deviceId}: permissions=[${updated.permissions.join(',')}] golems=${updated.golemIds.length} disabled=${updated.disabledAt !== null}`,
  );
  http.write(200, updated);
}

function deleteMember(http: MembersHttp, id: string): void {
  const outcome = http.store.deleteMember(id, http.now().toISOString());
  if (outcome === 'owner') {
    http.write(403, ownerProtected);
    return;
  }
  if (outcome === 'missing') {
    http.write(404, memberNotFound);
    return;
  }
  http.log?.(`members: deleted ${id} by device ${http.deviceId}, its devices revoked`);
  http.write(204, null);
}

async function pairMemberDevice(http: MembersHttp, id: string): Promise<void> {
  if (!http.hostDevice) {
    http.write(403, hostOnly);
    return;
  }
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const parsed = parseMemberPairingRequest(body.value);
  if (!parsed.success) {
    http.write(400, invalidMember);
    return;
  }
  const member = http.store.getMember(id);
  if (member === null) {
    http.write(404, memberNotFound);
    return;
  }
  if (member.disabledAt !== null) {
    http.write(409, memberDisabled);
    return;
  }
  const code = newPairingCode();
  const expiresAt = new Date(http.now().getTime() + pairingLifetimeMs).toISOString();
  http.store.insertPairing({
    id: http.newId(),
    code,
    name: parsed.data.name,
    platform: parsed.data.platform,
    expiresAt,
    memberId: member.id,
  });
  http.log?.(`members: pairing code for ${member.id} by device ${http.deviceId}`);
  http.write(201, { code, expiresAt, name: parsed.data.name, platform: parsed.data.platform });
}
