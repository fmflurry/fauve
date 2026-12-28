import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  doctorGolemId,
  memberPermissions,
  ownerMemberId,
  type Member,
  type MemberDevice,
  type MemberPermission,
} from '@fauve/shared';
import type { MemberAccess } from './authorization.js';

export type MemberPatch = {
  name?: string;
  permissions?: readonly MemberPermission[];
  golemIds?: readonly string[];
  disabledAt?: string | null;
};

export type MemberStore = {
  listMembers(): Member[];
  getMember(id: string): Member | null;
  createMember(member: { id: string; name: string; createdAt: string }): Member;
  updateMember(
    id: string,
    patch: MemberPatch,
  ): Member | 'owner' | 'unknown_golem' | 'unshareable_golem' | null;
  deleteMember(id: string, revokedAt: string): 'deleted' | 'owner' | 'missing';
  memberAccess(deviceId: string): MemberAccess | null;
  screenshotBotIds(screenshotId: string): string[];
  golemShared(botId: string): boolean;
};

type Row = Record<string, SQLOutputValue>;

const ownerName = 'Owner';

function str(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') {
    throw new Error(`Expected text for ${key}`);
  }
  return value;
}

function maybe(row: Row, key: string): string | null {
  const value = row[key];
  return value === null ? null : str(row, key);
}

function permissionsOf(value: string): MemberPermission[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return memberPermissions.filter((permission) => parsed.includes(permission));
}

export function prepareMemberSchema(db: DatabaseSync, nowIso: string): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      permissions TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      disabled_at TEXT
    );
    CREATE TABLE IF NOT EXISTS member_golems (
      member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      PRIMARY KEY (member_id, bot_id)
    );
    CREATE INDEX IF NOT EXISTS member_golems_bot ON member_golems(bot_id);
  `);
  const deviceColumns = db.prepare('PRAGMA table_info(devices)').all();
  if (!deviceColumns.some((row) => row['name'] === 'member_id')) {
    db.exec('ALTER TABLE devices ADD COLUMN member_id TEXT');
  }
  const pairingColumns = db.prepare('PRAGMA table_info(pairing_codes)').all();
  if (!pairingColumns.some((row) => row['name'] === 'member_id')) {
    db.exec('ALTER TABLE pairing_codes ADD COLUMN member_id TEXT');
  }
  db.prepare(
    `INSERT OR IGNORE INTO members (id, name, permissions, created_at, disabled_at)
     VALUES (?, ?, '[]', ?, NULL)`,
  ).run(ownerMemberId, ownerName, nowIso);
}

export function createMemberStore(
  db: DatabaseSync,
  isCompanion: (botId: string) => boolean,
): MemberStore {
  const selectMembers = db.prepare(
    'SELECT id, name, permissions, created_at, disabled_at FROM members ORDER BY created_at ASC, id ASC',
  );
  const selectMember = db.prepare(
    'SELECT id, name, permissions, created_at, disabled_at FROM members WHERE id = ?',
  );
  const selectGolems = db.prepare(
    'SELECT bot_id FROM member_golems WHERE member_id = ? ORDER BY bot_id ASC',
  );
  const selectDevices = db.prepare(
    `SELECT id, name, platform, created_at, revoked_at, last_seen_at FROM devices
     WHERE COALESCE(member_id, ?) = ? ORDER BY created_at ASC, id ASC`,
  );
  const insertMember = db.prepare(
    `INSERT INTO members (id, name, permissions, created_at, disabled_at)
     VALUES (?, ?, '[]', ?, NULL)`,
  );
  const renameMember = db.prepare('UPDATE members SET name = ? WHERE id = ?');
  const setPermissions = db.prepare('UPDATE members SET permissions = ? WHERE id = ?');
  const setDisabled = db.prepare('UPDATE members SET disabled_at = ? WHERE id = ?');
  const clearGolems = db.prepare('DELETE FROM member_golems WHERE member_id = ?');
  const shareGolem = db.prepare('INSERT INTO member_golems (member_id, bot_id) VALUES (?, ?)');
  const selectBot = db.prepare('SELECT id FROM bots WHERE id = ?');
  const revokeMemberDevices = db.prepare(
    'UPDATE devices SET revoked_at = ? WHERE member_id = ? AND revoked_at IS NULL',
  );
  const deleteMemberPairings = db.prepare(
    'UPDATE pairing_codes SET consumed_at = ? WHERE member_id = ? AND consumed_at IS NULL',
  );
  const deleteMemberRow = db.prepare('DELETE FROM members WHERE id = ?');
  const selectDeviceMember = db.prepare(
    `SELECT m.id, m.permissions FROM devices d
     JOIN members m ON m.id = COALESCE(d.member_id, ?)
     WHERE d.id = ? AND d.revoked_at IS NULL AND m.disabled_at IS NULL`,
  );
  const selectShared = db.prepare('SELECT 1 AS shared FROM member_golems WHERE bot_id = ? LIMIT 1');
  const selectScreenshotBots = db.prepare(
    'SELECT DISTINCT bot_id FROM messages WHERE screenshot_id = ?',
  );

  function golemIds(memberId: string): string[] {
    return selectGolems.all(memberId).map((row) => str(row, 'bot_id'));
  }

  function toMember(row: Row): Member {
    const id = str(row, 'id');
    const owner = id === ownerMemberId;
    return {
      id,
      name: str(row, 'name'),
      owner,
      permissions: owner ? [...memberPermissions] : permissionsOf(str(row, 'permissions')),
      golemIds: owner ? [] : golemIds(id),
      createdAt: str(row, 'created_at'),
      disabledAt: maybe(row, 'disabled_at'),
      devices: selectDevices.all(ownerMemberId, id).map(toMemberDevice),
    };
  }

  function inTransaction<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) {
        db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  function getMember(id: string): Member | null {
    const row = selectMember.get(id);
    return row ? toMember(row) : null;
  }

  return {
    listMembers() {
      return selectMembers.all().map(toMember);
    },
    getMember,
    createMember(member) {
      insertMember.run(member.id, member.name, member.createdAt);
      const created = getMember(member.id);
      if (created === null) {
        throw new Error(`Member was not stored: ${member.id}`);
      }
      return created;
    },
    updateMember(id, patch) {
      const changesRights =
        patch.permissions !== undefined ||
        patch.golemIds !== undefined ||
        patch.disabledAt !== undefined;
      const golems = patch.golemIds;
      const refused = inTransaction(() => {
        if (selectMember.get(id) === undefined) {
          return 'missing' as const;
        }
        if (id === ownerMemberId && changesRights) {
          return 'owner' as const;
        }
        if (golems !== undefined && golems.some((botId) => selectBot.get(botId) === undefined)) {
          return 'unknown_golem' as const;
        }
        if (golems?.some((botId) => botId === doctorGolemId || isCompanion(botId)) === true) {
          return 'unshareable_golem' as const;
        }
        if (patch.name !== undefined) {
          renameMember.run(patch.name, id);
        }
        if (patch.permissions !== undefined) {
          setPermissions.run(JSON.stringify(patch.permissions), id);
        }
        if (patch.disabledAt !== undefined) {
          setDisabled.run(patch.disabledAt, id);
        }
        if (patch.disabledAt !== undefined && patch.disabledAt !== null) {
          deleteMemberPairings.run(patch.disabledAt, id);
        }
        if (golems !== undefined) {
          clearGolems.run(id);
          for (const botId of golems) {
            shareGolem.run(id, botId);
          }
        }
        return null;
      });
      if (refused === 'missing') {
        return null;
      }
      return refused ?? getMember(id);
    },
    deleteMember(id, revokedAt) {
      if (id === ownerMemberId) {
        return 'owner';
      }
      return inTransaction(() => {
        if (selectMember.get(id) === undefined) {
          return 'missing' as const;
        }
        revokeMemberDevices.run(revokedAt, id);
        deleteMemberPairings.run(revokedAt, id);
        deleteMemberRow.run(id);
        return 'deleted' as const;
      });
    },
    memberAccess(deviceId) {
      const row = selectDeviceMember.get(ownerMemberId, deviceId);
      if (row === undefined) {
        return null;
      }
      const memberId = str(row, 'id');
      const owner = memberId === ownerMemberId;
      return {
        memberId,
        owner,
        permissions: new Set(owner ? memberPermissions : permissionsOf(str(row, 'permissions'))),
        golemIds: new Set(owner ? [] : golemIds(memberId)),
      };
    },
    golemShared(botId) {
      return selectShared.get(botId) !== undefined;
    },
    screenshotBotIds(screenshotId) {
      return selectScreenshotBots.all(screenshotId).map((row) => str(row, 'bot_id'));
    },
  };
}

function toMemberDevice(row: Row): MemberDevice {
  const platform = str(row, 'platform');
  if (platform !== 'host' && platform !== 'darwin' && platform !== 'linux' && platform !== 'ios') {
    throw new Error(`Unknown device platform: ${platform}`);
  }
  return {
    id: str(row, 'id'),
    name: str(row, 'name'),
    platform,
    createdAt: str(row, 'created_at'),
    revokedAt: maybe(row, 'revoked_at'),
    lastSeenAt: maybe(row, 'last_seen_at'),
  };
}
