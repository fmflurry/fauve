export type DevicePlatform = 'darwin' | 'linux' | 'ios';

export type DeviceIdentity = {
  readonly id: string;
  readonly name: string;
  readonly platform: DevicePlatform;
};

type DeviceStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const deviceIdKey = 'fauve.deviceId';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function newDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function devicePlatformOf(userAgent: string, maxTouchPoints = 0): DevicePlatform {
  if (/iPhone|iPad|iPod/.test(userAgent)) {
    return 'ios';
  }
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) {
    return 'ios';
  }
  return /Macintosh|Mac OS X/.test(userAgent) ? 'darwin' : 'linux';
}

export function osNameOf(userAgent: string, maxTouchPoints = 0): string {
  if (/iPhone/.test(userAgent)) {
    return 'iPhone';
  }
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) {
    return 'iPad';
  }
  if (/Android/.test(userAgent)) {
    return 'Android';
  }
  if (/Macintosh|Mac OS X/.test(userAgent)) {
    return 'macOS';
  }
  if (/Windows/.test(userAgent)) {
    return 'Windows';
  }
  return 'Linux';
}

export function appNameOf(userAgent: string, desktop: boolean): string {
  if (desktop) {
    return 'Fauve app';
  }
  if (/Edg\//.test(userAgent)) {
    return 'Edge';
  }
  if (/OPR\//.test(userAgent)) {
    return 'Opera';
  }
  if (/Firefox\//.test(userAgent)) {
    return 'Firefox';
  }
  if (/Chrome\//.test(userAgent)) {
    return 'Chrome';
  }
  return /Safari\//.test(userAgent) ? 'Safari' : 'Web browser';
}

export function deviceNameOf(userAgent: string, desktop: boolean, maxTouchPoints = 0): string {
  return `${appNameOf(userAgent, desktop)} on ${osNameOf(userAgent, maxTouchPoints)}`.slice(0, 40);
}

export function deviceIdentity(
  userAgent: string,
  desktop: boolean,
  storage: DeviceStorage | null,
  mint: () => string,
  maxTouchPoints = 0,
): DeviceIdentity {
  const kept = storage === null ? null : readId(storage);
  const id = kept ?? mint();
  if (kept === null && storage !== null) {
    try {
      storage.setItem(deviceIdKey, id);
    } catch {
      // Storage is blocked: this session keeps its id, and the next one mints another.
    }
  }
  return {
    id,
    name: deviceNameOf(userAgent, desktop, maxTouchPoints),
    platform: devicePlatformOf(userAgent, maxTouchPoints),
  };
}

function readId(storage: DeviceStorage): string | null {
  try {
    const kept = storage.getItem(deviceIdKey);
    return kept !== null && uuidPattern.test(kept) ? kept : null;
  } catch {
    return null;
  }
}

export function currentDeviceIdentity(desktop: boolean): DeviceIdentity {
  const storage = (): DeviceStorage | null => {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
      return null;
    }
  };
  return deviceIdentity(
    typeof navigator === 'undefined' ? '' : navigator.userAgent,
    desktop,
    storage(),
    newDeviceId,
    typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints,
  );
}
