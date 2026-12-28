import { parseLocalCommand, type LocalCommand } from '@fauve/shared';
import { authHeaders, requestJson } from './gateway-json';
import type { FetchLike } from './load-bots';

export async function loadLocalCommands(
  baseUrl: string,
  token: string,
  deviceId: string,
  fetchImpl: FetchLike = fetch,
): Promise<LocalCommand[]> {
  const payload = await requestJson(baseUrl, `/v1/devices/${deviceId}/commands`, fetchImpl, {
    headers: authHeaders(token),
  });
  if (!isRecord(payload) || !Array.isArray(payload['commands'])) {
    throw new Error('Command list is invalid');
  }
  return payload['commands'].map((item) => {
    const parsed = parseLocalCommand(item);
    if (!parsed.success) {
      throw new Error('Command list is invalid');
    }
    return parsed.data;
  });
}

export async function completeLocalCommand(
  baseUrl: string,
  token: string,
  deviceId: string,
  commandId: string,
  result: string,
  fetchImpl: FetchLike = fetch,
): Promise<LocalCommand> {
  const payload = await requestJson(
    baseUrl,
    `/v1/devices/${deviceId}/commands/${commandId}`,
    fetchImpl,
    {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ result }),
    },
  );
  const parsed = parseLocalCommand(payload);
  if (!parsed.success) {
    throw new Error('Command list is invalid');
  }
  return parsed.data;
}

export async function claimLocalCommands(
  baseUrl: string,
  token: string,
  deviceId: string,
  fetchImpl: FetchLike = fetch,
): Promise<number> {
  const pending = await loadLocalCommands(baseUrl, token, deviceId, fetchImpl);
  for (const command of pending) {
    await completeLocalCommand(
      baseUrl,
      token,
      deviceId,
      command.id,
      'Claimed on this phone.',
      fetchImpl,
    );
  }
  return pending.length;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
