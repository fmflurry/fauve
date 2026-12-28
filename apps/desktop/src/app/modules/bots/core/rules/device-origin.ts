import { cleanDeviceHint, type DeviceDescriptor, type DeviceKind } from '@fauve/shared';
import { deviceNameOf, osNameOf } from '@/connection/device-identity';

export type DeviceOriginInput = {
  readonly desktop: boolean;
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  readonly machineName: string | null;
  readonly computerId: string | null;
};

export function deviceKindOf(desktop: boolean, userAgent: string, maxTouchPoints = 0): DeviceKind {
  if (desktop) {
    return 'desktop';
  }
  const os = osNameOf(userAgent, maxTouchPoints);
  return os === 'iPhone' || os === 'iPad' || os === 'Android' ? 'phone' : 'web';
}

export function describeDevice(input: DeviceOriginInput): DeviceDescriptor | null {
  const kind = deviceKindOf(input.desktop, input.userAgent, input.maxTouchPoints);
  const machine = input.machineName?.trim() ?? '';
  return cleanDeviceHint({
    kind,
    name:
      kind === 'desktop' && machine.length > 0
        ? machine
        : deviceNameOf(input.userAgent, input.desktop, input.maxTouchPoints),
    os: osNameOf(input.userAgent, input.maxTouchPoints),
    computerId: kind === 'desktop' ? input.computerId : null,
  });
}
