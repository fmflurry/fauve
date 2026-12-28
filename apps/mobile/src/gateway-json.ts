import type { FetchLike } from './load-bots';

export async function requestJson(
  baseUrl: string,
  path: string,
  fetchImpl: FetchLike,
  init?: RequestInit,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}${path}`, init);
  } catch {
    throw new Error('Gateway unavailable');
  }
  if (!response.ok) {
    throw new Error('Gateway unavailable');
  }
  return response.json().catch(() => null);
}

export function authHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}
