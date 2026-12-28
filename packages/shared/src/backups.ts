import { z } from 'zod';

export const backupKinds = ['daily', 'manual', 'before-restore'] as const;
export type BackupKind = (typeof backupKinds)[number];

export const manualBackupsMax = 20;

const backupIdSchema = z
  .string()
  .regex(/^fauve-\d{8}T\d{9}Z-(?:daily|manual|before-restore)\.sqlite$/);

const backupSchema = z.object({
  id: backupIdSchema,
  kind: z.enum(backupKinds),
  createdAt: z.iso.datetime(),
  bytes: z.number().int().nonnegative(),
});

const backupStateSchema = z.object({
  backups: z.array(backupSchema),
  folder: z.string(),
  automatic: z.boolean(),
  running: z.boolean(),
  error: z.string().nullable(),
  restoring: backupIdSchema.nullable(),
});

const restoreRequestSchema = z.strictObject({ id: backupIdSchema });

export type Backup = z.infer<typeof backupSchema>;
export type BackupState = z.infer<typeof backupStateSchema>;

export const isBackupId = (value: unknown): value is string =>
  backupIdSchema.safeParse(value).success;
export const parseBackupState = (value: unknown) => backupStateSchema.safeParse(value);
export const parseRestoreRequest = (value: unknown) => restoreRequestSchema.safeParse(value);
