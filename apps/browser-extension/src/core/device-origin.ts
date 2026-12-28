import { cleanDeviceHint, type DeviceDescriptor } from '@fauve/shared';

export function browserOf(userAgent: string): string {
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
  return 'Browser';
}

export function osOf(userAgent: string): string {
  if (/CrOS/.test(userAgent)) {
    return 'ChromeOS';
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

export function extensionDevice(userAgent: string): DeviceDescriptor | null {
  const os = osOf(userAgent);
  return cleanDeviceHint({
    kind: 'extension',
    name: `Fauve extension in ${browserOf(userAgent)} on ${os}`,
    os,
    computerId: null,
  });
}
