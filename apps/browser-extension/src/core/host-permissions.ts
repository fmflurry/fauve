import type { BrowserKind } from './browser-adapter';

export function anyPageOriginsFor(kind: BrowserKind): readonly string[] {
  return kind === 'firefox' ? ['<all_urls>'] : ['http://*/*', 'https://*/*'];
}

export const anyPageOrigins =
  import.meta.env.MODE === 'firefox' ? ['<all_urls>'] : ['http://*/*', 'https://*/*'];

export type HostPermissions = {
  contains(permissions: { origins: string[] }): Promise<boolean>;
  request(permissions: { origins: string[] }): Promise<boolean>;
  remove(permissions: { origins: string[] }): Promise<boolean>;
};

export const attachAddedKey = 'attachAddedOrigins';

export type AttachGrant = { readonly granted: boolean; readonly added: readonly string[] };

// Asks Chrome for the any-page hosts the extension does not hold yet. Call it during the owner's
// click: Chrome only prompts inside a user gesture.
export async function grantAnyPages(permissions: HostPermissions): Promise<AttachGrant> {
  const held = await Promise.all(
    anyPageOrigins.map((origin) => permissions.contains({ origins: [origin] })),
  );
  const missing = anyPageOrigins.filter((_, index) => held[index] !== true);
  if (missing.length === 0) {
    return { granted: true, added: [] };
  }
  const granted = await permissions.request({ origins: missing });
  return { granted, added: granted ? missing : [] };
}

export async function releaseAnyPages(
  permissions: HostPermissions,
  added: readonly string[],
  gatewayPattern: string,
): Promise<boolean> {
  const own = added.filter((origin) => anyPageOrigins.includes(origin));
  if (own.length > 0) {
    await permissions.remove({ origins: [...own] }).catch(() => false);
  }
  if (await permissions.contains({ origins: [gatewayPattern] }).catch(() => false)) {
    return true;
  }
  return permissions.request({ origins: [gatewayPattern] }).catch(() => false);
}

export function readAttachAdded(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((origin): origin is string => anyPageOrigins.includes(origin as string))
    : [];
}
