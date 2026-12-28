import { parseDeviceSession, type DeviceSession } from '@fauve/shared';
import { requestJson } from './gateway-json';
import type { FetchLike } from './load-bots';

export async function redeemPairing(
  baseUrl: string,
  code: string,
  fetchImpl: FetchLike = fetch,
): Promise<DeviceSession> {
  const payload = await requestJson(baseUrl, '/v1/pairing/redeem', fetchImpl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: code.trim().toUpperCase() }),
  });
  const parsed = parseDeviceSession(payload);
  if (!parsed.success) {
    throw new Error('Pairing response is invalid');
  }
  return parsed.data;
}
