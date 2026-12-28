import { describe, expect, it } from 'vitest';
import { memoryStorage } from './session-store';
import {
  allowAllKey,
  readAllowAll,
  tabSettingsKey,
  tabSettingsVersion,
  writeAllowAll,
} from './tab-mode';

describe('Allow all tab actions setting', () => {
  it('is on for a new install, and the migration stores it', async () => {
    const storage = memoryStorage();
    expect(await readAllowAll(storage)).toBe(true);
    expect(storage.data.get(allowAllKey)).toBe(true);
    expect(storage.data.get(tabSettingsKey)).toBe(tabSettingsVersion);
  });

  it('turns on for an install from before the setting, keeping its other settings', async () => {
    const storage = memoryStorage();
    await storage.set({ lendTabs: true, selectedBotId: 'b1', gateway: { baseUrl: 'x' } });
    expect(await readAllowAll(storage)).toBe(true);
    expect(storage.data.get(allowAllKey)).toBe(true);
    expect(storage.data.get('lendTabs')).toBe(true);
    expect(storage.data.get('selectedBotId')).toBe('b1');
  });

  it("keeps the owner's choice once migrated", async () => {
    const storage = memoryStorage();
    await readAllowAll(storage);
    await writeAllowAll(storage, false);
    expect(await readAllowAll(storage)).toBe(false);
    await writeAllowAll(storage, true);
    expect(await readAllowAll(storage)).toBe(true);
  });

  it('migrates a stray value with no version, and reads anything but false as on', async () => {
    const stray = memoryStorage();
    await stray.set({ [allowAllKey]: false });
    expect(await readAllowAll(stray)).toBe(true);
    const odd = memoryStorage();
    await odd.set({ [allowAllKey]: 'yes', [tabSettingsKey]: tabSettingsVersion });
    expect(await readAllowAll(odd)).toBe(true);
    const later = memoryStorage();
    await later.set({ [allowAllKey]: false, [tabSettingsKey]: tabSettingsVersion + 1 });
    expect(await readAllowAll(later)).toBe(false);
  });
});
