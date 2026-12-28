import { z } from 'zod';

export const connectorIds = ['apple-apps', 'office365'] as const;

export const office365ServerName = 'office365';

export const office365SignInStates = [
  'unknown',
  'signed-out',
  'pending',
  'signed-in',
  'failed',
] as const;

export const office365StoredSignInStates = ['signed-out', 'signed-in', 'failed'] as const;

export function isOffice365StoredSignInState(
  value: string,
): value is (typeof office365StoredSignInStates)[number] {
  return office365StoredSignInStates.some((known) => known === value);
}

const office365SignInSchema = z.object({
  state: z.enum(office365SignInStates),
  account: z.string().min(1).max(200).nullable(),
  verificationUrl: z.string().min(1).max(300).nullable(),
  userCode: z.string().min(1).max(40).nullable(),
  message: z.string().max(300).nullable(),
  checkedAt: z.string().nullable(),
});

const connectorViewSchema = z.object({
  id: z.enum(connectorIds),
  name: z.string().min(1).max(40),
  summary: z.string().min(1).max(300),
  serverName: z.string().min(1).max(80),
  enabled: z.boolean(),
  available: z.boolean(),
  unavailable: z.string().min(1).max(200).nullable(),
  hostOnly: z.boolean(),
  signIn: office365SignInSchema.nullable(),
});

const connectorListSchema = z.object({
  hostDevice: z.boolean(),
  connectors: z.array(connectorViewSchema),
});

const connectorToggleSchema = z.strictObject({ enabled: z.boolean() });

export const parseConnectorList = (value: unknown) => connectorListSchema.safeParse(value);
export const parseOffice365SignIn = (value: unknown) => office365SignInSchema.safeParse(value);
export const parseConnectorToggle = (value: unknown) => connectorToggleSchema.safeParse(value);

export type ConnectorId = (typeof connectorIds)[number];
export type ConnectorView = z.infer<typeof connectorViewSchema>;
export type ConnectorList = z.infer<typeof connectorListSchema>;
export type ConnectorToggle = z.infer<typeof connectorToggleSchema>;
export type Office365SignIn = z.infer<typeof office365SignInSchema>;
export type Office365SignInState = Office365SignIn['state'];
export type Office365StoredSignInState = (typeof office365StoredSignInStates)[number];
