import { z } from 'zod';

export const ownerMemberId = '00000000-0000-4000-8000-000000000002';

export const memberPermissions = [
  'golems.chat',
  'golems.configure',
  'computers.control',
  'agents.manage',
] as const;

export type MemberPermission = (typeof memberPermissions)[number];

export const hostEquivalentPermissions: readonly MemberPermission[] = [
  'golems.chat',
  'golems.configure',
  'agents.manage',
];

export const memberNameMaxLength = 40;
export const memberGolemsMax = 200;

const memberName = z.string().trim().min(1).max(memberNameMaxLength);
const permissionSchema = z.enum(memberPermissions);

const memberDeviceSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(40),
  platform: z.enum(['host', 'darwin', 'linux', 'ios']),
  createdAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
  lastSeenAt: z.iso.datetime().nullable(),
});

const memberSchema = z.object({
  id: z.uuid(),
  name: memberName,
  owner: z.boolean(),
  permissions: z.array(permissionSchema),
  golemIds: z.array(z.uuid()),
  createdAt: z.iso.datetime(),
  disabledAt: z.iso.datetime().nullable(),
  devices: z.array(memberDeviceSchema),
});

const memberListSchema = z.object({ members: z.array(memberSchema) });

const createMemberRequestSchema = z.strictObject({ name: memberName });

const updateMemberRequestSchema = z
  .strictObject({
    name: memberName.optional(),
    permissions: z
      .array(permissionSchema)
      .max(memberPermissions.length)
      .refine((list) => new Set(list).size === list.length, 'duplicate permission')
      .optional(),
    golemIds: z
      .array(z.uuid())
      .max(memberGolemsMax)
      .refine((list) => new Set(list).size === list.length, 'duplicate golem')
      .optional(),
    disabled: z.boolean().optional(),
    acknowledgeHostAccess: z.literal(true).optional(),
  })
  .refine(
    (patch) =>
      patch.name !== undefined ||
      patch.permissions !== undefined ||
      patch.golemIds !== undefined ||
      patch.disabled !== undefined,
    'empty patch',
  );

const memberPairingRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(40),
  platform: z.enum(['darwin', 'linux', 'ios']),
});

const meSchema = z.object({
  member: z.object({ id: z.uuid(), name: memberName, owner: z.boolean() }),
  deviceId: z.uuid(),
  hostDevice: z.boolean(),
  permissions: z.array(permissionSchema),
});

export type MemberDevice = z.infer<typeof memberDeviceSchema>;
export type Member = z.infer<typeof memberSchema>;
export type MemberList = z.infer<typeof memberListSchema>;
export type CreateMemberRequest = z.infer<typeof createMemberRequestSchema>;
export type UpdateMemberRequest = z.infer<typeof updateMemberRequestSchema>;
export type MemberPairingRequest = z.infer<typeof memberPairingRequestSchema>;
export type Me = z.infer<typeof meSchema>;

export const parseMember = (value: unknown) => memberSchema.safeParse(value);
export const parseMemberList = (value: unknown) => memberListSchema.safeParse(value);
export const parseCreateMemberRequest = (value: unknown) =>
  createMemberRequestSchema.safeParse(value);
export const parseUpdateMemberRequest = (value: unknown) =>
  updateMemberRequestSchema.safeParse(value);
export const parseMemberPairingRequest = (value: unknown) =>
  memberPairingRequestSchema.safeParse(value);
export const parseMe = (value: unknown) => meSchema.safeParse(value);

type Grant = { permissions: readonly MemberPermission[]; golemIds: readonly string[] };

export function grantsHostAccess(before: Grant, after: Grant): boolean {
  const addsPermission = after.permissions.some(
    (permission) =>
      hostEquivalentPermissions.includes(permission) && !before.permissions.includes(permission),
  );
  const usesGolems = after.permissions.some((permission) => permission.startsWith('golems.'));
  const addsGolem = after.golemIds.some((id) => !before.golemIds.includes(id));
  return addsPermission || (usesGolems && addsGolem);
}
