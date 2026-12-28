import { z } from 'zod';

export const deviceKinds = ['desktop', 'phone', 'extension', 'web'] as const;
export type DeviceKind = (typeof deviceKinds)[number];

export const deviceNameMaxLength = 60;
export const deviceOsMaxLength = 40;

export function sanitizeDeviceLabel(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  const kept = value
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} ._'’+#-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(kept).slice(0, maxLength).join('').trim();
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const deviceHintSchema = z.object({
  kind: z.string().max(40).optional(),
  name: z.string().max(400).optional(),
  os: z.string().max(200).optional(),
  computerId: z.string().max(100).nullable().optional(),
});
export type DeviceHint = z.infer<typeof deviceHintSchema>;

export const deviceDescriptorSchema = z.strictObject({
  kind: z.enum(deviceKinds),
  name: z.string().min(1).max(deviceNameMaxLength),
  os: z.string().min(1).max(deviceOsMaxLength),
  computerId: z.uuid().nullable(),
});
export type DeviceDescriptor = z.infer<typeof deviceDescriptorSchema>;

export function isDeviceKind(value: unknown): value is DeviceKind {
  return typeof value === 'string' && (deviceKinds as readonly string[]).includes(value);
}

export function cleanDeviceHint(hint: unknown): DeviceDescriptor | null {
  const parsed = deviceHintSchema.safeParse(hint);
  if (!parsed.success || !isDeviceKind(parsed.data.kind)) {
    return null;
  }
  const name = sanitizeDeviceLabel(parsed.data.name, deviceNameMaxLength);
  const os = sanitizeDeviceLabel(parsed.data.os, deviceOsMaxLength);
  const computerId = parsed.data.computerId ?? null;
  return {
    kind: parsed.data.kind,
    name: name.length > 0 ? name : 'Unnamed device',
    os: os.length > 0 ? os : 'unknown OS',
    computerId:
      parsed.data.kind === 'desktop' && computerId !== null && uuidPattern.test(computerId)
        ? computerId.toLowerCase()
        : null,
  };
}

export function parseDeviceDescriptor(value: unknown): DeviceDescriptor | null {
  const parsed = deviceDescriptorSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function deviceOriginLine(device: DeviceDescriptor | null | undefined): string {
  if (device === null || device === undefined) {
    return 'Message sent from: unknown origin';
  }
  const details = [device.kind, device.os];
  if (device.computerId !== null) {
    details.push(`computer id ${device.computerId}`);
  }
  return `Message sent from: ${device.name} (${details.join(', ')})`;
}
