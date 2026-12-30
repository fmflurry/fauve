import type { FetchLike } from './load-bots';

export class GatewayHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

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
    const payload: unknown = await response.json().catch(() => null);
    const error =
      typeof payload === 'object' &&
      payload !== null &&
      'error' in payload &&
      typeof payload.error === 'object' &&
      payload.error !== null
        ? payload.error
        : null;
    const code =
      error !== null && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'http_error';
    const message =
      error !== null &&
      'message' in error &&
      typeof error.message === 'string' &&
      error.message.length > 0
        ? error.message
        : 'Gateway unavailable';
    throw new GatewayHttpError(response.status, code, message);
  }
  return response.json().catch(() => null);
}

export function authHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}
