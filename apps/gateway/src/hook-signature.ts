import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hookSignatureHeaders } from '@fauve/shared';

export const hookSignatureToleranceMs = 5 * 60 * 1000;
const deliveryIdPattern = /^[\x21-\x7e]{1,200}$/;
const timestampPattern = /^\d{1,12}$/;
const signaturePattern = /^sha256=([0-9a-f]{64})$/;

export function generateHookSecret(): string {
  return `whsec_${randomBytes(32).toString('base64')}`;
}

export function signHook(
  secret: string,
  timestamp: string,
  deliveryId: string,
  body: Buffer | string,
): string {
  const hmac = createHmac('sha256', Buffer.from(secret, 'utf8'));
  hmac.update(`${timestamp}.${deliveryId}.`);
  hmac.update(body);
  return `sha256=${hmac.digest('hex')}`;
}

export type HookSignatureRefusal = 'missing' | 'stale' | 'mismatch' | 'replayed';

export type HookSignatureCheck = { ok: true } | { ok: false; reason: HookSignatureRefusal };

type Headers = Readonly<Record<string, string | string[] | undefined>>;

function header(headers: Headers, name: string): string | null {
  const value = headers[name];
  return typeof value === 'string' ? value.trim() : null;
}

export class HookDeliveries {
  private readonly seen = new Map<string, number>();

  constructor(private readonly max = 10_000) {}

  take(routineId: string, deliveryId: string, nowMs: number): boolean {
    for (const [key, at] of this.seen) {
      if (nowMs - at <= 2 * hookSignatureToleranceMs && this.seen.size < this.max) {
        break;
      }
      this.seen.delete(key);
    }
    const key = `${routineId}\n${deliveryId}`;
    if (this.seen.has(key)) {
      return false;
    }
    this.seen.set(key, nowMs);
    return true;
  }
}

export function verifyHookSignature(input: {
  readonly secret: string;
  readonly headers: Headers;
  readonly body: Buffer;
  readonly nowMs: number;
  readonly routineId: string;
  readonly deliveries: HookDeliveries;
}): HookSignatureCheck {
  const timestamp = header(input.headers, hookSignatureHeaders.timestamp);
  const deliveryId = header(input.headers, hookSignatureHeaders.deliveryId);
  const signature = header(input.headers, hookSignatureHeaders.signature);
  if (
    timestamp === null ||
    deliveryId === null ||
    signature === null ||
    !timestampPattern.test(timestamp) ||
    !deliveryIdPattern.test(deliveryId)
  ) {
    return { ok: false, reason: 'missing' };
  }
  const given = signaturePattern.exec(signature.toLowerCase())?.[1];
  if (given === undefined) {
    return { ok: false, reason: 'missing' };
  }
  if (Math.abs(input.nowMs - Number(timestamp) * 1000) > hookSignatureToleranceMs) {
    return { ok: false, reason: 'stale' };
  }
  const expected = signHook(input.secret, timestamp, deliveryId, input.body).slice(7);
  if (!timingSafeEqual(Buffer.from(given, 'utf8'), Buffer.from(expected, 'utf8'))) {
    return { ok: false, reason: 'mismatch' };
  }
  if (!input.deliveries.take(input.routineId, deliveryId, input.nowMs)) {
    return { ok: false, reason: 'replayed' };
  }
  return { ok: true };
}
