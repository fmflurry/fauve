import { parseBot, isSpecialist, type Bot } from '@fauve/shared';
export function visibleBots(bots: Bot[], showAll: boolean) {
  return showAll ? bots : bots.filter((b) => !isSpecialist(b));
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export async function loadBots(
  baseUrl: string,
  fetchImpl: FetchLike = fetch,
  token?: string,
): Promise<Bot[]> {
  let response: Response;
  const url = `${baseUrl.replace(/\/+$/, '')}/v1/bots`;
  try {
    response = token
      ? await fetchImpl(url, { headers: { authorization: `Bearer ${token}` } })
      : await fetchImpl(url);
  } catch {
    throw new Error('Gateway unavailable');
  }
  if (!response.ok) {
    throw new Error('Gateway unavailable');
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!isRecord(payload) || !Array.isArray(payload['bots'])) {
    throw new Error('Golem list is invalid');
  }
  return payload['bots'].map((item) => {
    const parsed = parseBot(item);
    if (!parsed.success) {
      throw new Error('Golem list is invalid');
    }
    return parsed.data;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
