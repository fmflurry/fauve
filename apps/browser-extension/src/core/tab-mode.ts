import type { StorageArea } from './session-store';

export const allowAllKey = 'tabAllowAll';
export const tabSettingsKey = 'tabSettingsVersion';
export const tabSettingsVersion = 1;

export async function readAllowAll(storage: StorageArea): Promise<boolean> {
  const [stored, version] = await Promise.all([
    storage.get(allowAllKey),
    storage.get(tabSettingsKey),
  ]);
  const migrated = version[tabSettingsKey];
  if (typeof migrated !== 'number' || migrated < tabSettingsVersion) {
    await storage.set({ [allowAllKey]: true, [tabSettingsKey]: tabSettingsVersion });
    return true;
  }
  return stored[allowAllKey] !== false;
}

export function writeAllowAll(storage: StorageArea, allowAll: boolean): Promise<void> {
  return storage.set({ [allowAllKey]: allowAll, [tabSettingsKey]: tabSettingsVersion });
}
