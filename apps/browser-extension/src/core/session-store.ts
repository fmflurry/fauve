import { parseDevice, type Device } from '@fauve/shared';

export type GatewaySession = {
  readonly baseUrl: string;
  readonly token: string;
  readonly device: Device;
};

export type StorageArea = {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
};

const sessionKey = 'gateway';
const retiredKeys = ['selectedBotId'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function readSession(storage: StorageArea): Promise<GatewaySession | null> {
  const value = (await storage.get(sessionKey))[sessionKey];
  if (!isRecord(value) || typeof value.baseUrl !== 'string' || typeof value.token !== 'string') {
    return null;
  }
  const device = parseDevice(value.device);
  if (!device.success || !/^[a-f0-9]{64}$/.test(value.token)) {
    return null;
  }
  return { baseUrl: value.baseUrl, token: value.token, device: device.data };
}

export function writeSession(storage: StorageArea, session: GatewaySession): Promise<void> {
  return storage.set({ [sessionKey]: session });
}

export async function forgetSession(storage: StorageArea): Promise<void> {
  await storage.remove(sessionKey);
  await forgetRetiredKeys(storage);
}

export async function forgetRetiredKeys(storage: StorageArea): Promise<void> {
  for (const key of retiredKeys) {
    await storage.remove(key);
  }
}

export function memoryStorage(): StorageArea & { readonly data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get(key) {
      return data.has(key) ? { [key]: data.get(key) } : {};
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) {
        data.set(key, structuredClone(value));
      }
    },
    async remove(key) {
      data.delete(key);
    },
  };
}
