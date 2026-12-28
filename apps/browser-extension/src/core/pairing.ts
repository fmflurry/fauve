import { parseDeviceSession } from '@fauve/shared';
import { normalizeGatewayUrl } from './gateway-url';
import type { GatewaySession } from './session-store';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export async function redeemPairingCode(
  fetchFn: FetchLike,
  typedUrl: string,
  typedCode: string,
): Promise<GatewaySession> {
  const baseUrl = normalizeGatewayUrl(typedUrl);
  const code = typedCode.replace(/[\s-]+/g, '').toUpperCase();
  if (!/^[A-Z2-9]{8}$/.test(code)) {
    throw new Error('A pairing code is 8 letters and digits');
  }
  let response: Response;
  try {
    response = await fetchFn(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
  } catch {
    throw new Error('The gateway could not be reached');
  }
  const payload: unknown = await response.json().catch(() => null);
  const session = parseDeviceSession(payload);
  if (!response.ok || !session.success) {
    throw new Error('The pairing code was not accepted');
  }
  return { baseUrl, token: session.data.token, device: session.data.device };
}
