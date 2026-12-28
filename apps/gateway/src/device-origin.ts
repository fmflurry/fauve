import {
  cleanDeviceHint,
  deviceNameMaxLength,
  sanitizeDeviceLabel,
  type ComputerView,
  type DeviceDescriptor,
} from '@fauve/shared';

export type OriginComputers = {
  registeredBy(senderId: string): readonly ComputerView[];
};

export function resolveDeviceOrigin(input: {
  readonly hint: unknown;
  readonly senderId: string;
  readonly computers?: OriginComputers | undefined;
}): DeviceDescriptor | null {
  const cleaned = cleanDeviceHint(input.hint);
  if (cleaned === null) {
    return null;
  }
  if (cleaned.kind !== 'desktop') {
    return { ...cleaned, computerId: null };
  }
  const own = input.computers?.registeredBy(input.senderId) ?? [];
  const claimed =
    cleaned.computerId === null ? undefined : own.find((entry) => entry.id === cleaned.computerId);
  const computer = claimed ?? (own.length === 1 ? own[0] : undefined);
  if (computer === undefined) {
    return { ...cleaned, computerId: null };
  }
  const registered = sanitizeDeviceLabel(computer.name, deviceNameMaxLength);
  return {
    ...cleaned,
    name: registered.length > 0 ? registered : cleaned.name,
    computerId: computer.id,
  };
}
