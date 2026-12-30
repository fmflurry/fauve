import { Injectable, inject } from '@angular/core';
import { ActionFeedback } from '@/core/action-feedback';
import { voiceContentType } from '@fauve/shared';
import { currentDeviceIdentity } from '@/connection/device-identity';
import { isTauriRuntime } from '@/connection/gateway-connection';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';

@Injectable()
export class GatewayEndpoint {
  private readonly urls = inject(GatewayUrlPort);
  private readonly feedback = inject(ActionFeedback);

  get(path: string, signal?: AbortSignal): Promise<unknown> {
    return this.send(path, { method: 'GET', signal });
  }

  post(path: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
    return this.send(path, {
      ...(signal ? { signal } : {}),
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  patch(path: string, body: unknown): Promise<unknown> {
    return this.send(path, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  }

  put(path: string, body?: unknown, redirect: RequestRedirect = 'follow'): Promise<unknown> {
    return this.send(path, {
      method: 'PUT',
      redirect,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  postBytes(path: string, body: Uint8Array<ArrayBuffer>): Promise<unknown> {
    return this.send(path, {
      method: 'POST',
      headers: { 'content-type': voiceContentType },
      body,
    });
  }

  postFile(path: string, body: Blob): Promise<unknown> {
    return this.send(path, {
      method: 'POST',
      headers: { 'content-type': body.type.length > 0 ? body.type : 'application/octet-stream' },
      body,
    });
  }

  delete(path: string): Promise<unknown> {
    return this.send(path, { method: 'DELETE' });
  }

  postStream(path: string, body: unknown, signal: AbortSignal): Promise<Response> {
    return this.feedback.request(
      this.sendRaw(path, {
        method: 'POST',
        body: JSON.stringify(body),
        signal,
      }),
    );
  }

  getStream(path: string, signal: AbortSignal): Promise<Response> {
    return this.feedback.request(this.sendRaw(path, { signal }));
  }

  private send(path: string, init: RequestInit): Promise<unknown> {
    // JSON actions finish after decoding. For a live stream only the handshake is pending.
    return this.feedback.request(this.sendJson(path, init));
  }

  private async sendJson(path: string, init: RequestInit): Promise<unknown> {
    const response = await this.sendRaw(path, init);
    // A proxy can return an error page or close the connection mid-download
    // after fetch has already resolved with successful headers.
    const payload: unknown = await response.json().catch(() => null);
    if (
      init.method === 'GET' &&
      init.signal &&
      (payload === null || [408, 502, 503, 504].includes(response.status))
    ) {
      throw new GatewayRequestError('unavailable', 'Gateway unavailable');
    }
    if (!response.ok) {
      throw failure(payload);
    }
    return payload;
  }

  private async sendRaw(path: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    if (init?.body !== undefined && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    const token = this.urls.token().trim();
    if (token.length > 0) {
      headers.set('authorization', `Bearer ${token}`);
    }
    const identity = currentDeviceIdentity(isTauriRuntime());
    headers.set('x-fauve-device-id', identity.id);
    headers.set('x-fauve-device-name', identity.name);
    headers.set('x-fauve-device-platform', identity.platform);
    try {
      return await fetch(this.url(path), { ...init, headers });
    } catch (error) {
      if (init?.signal?.aborted) {
        throw error;
      }
      throw new GatewayRequestError('unavailable', 'Gateway unavailable');
    }
  }

  baseUrl(): string {
    return this.urls.current().replace(/\/+$/, '');
  }

  private url(path: string): string {
    return `${this.baseUrl()}${path}`;
  }
}

function failure(payload: unknown): GatewayRequestError {
  if (!isRecord(payload) || !isRecord(payload['error'])) {
    return new GatewayRequestError('unavailable', 'Gateway unavailable');
  }
  const code = payload['error']['code'];
  const message = payload['error']['message'];
  if (typeof code === 'string' && typeof message === 'string' && message.length > 0) {
    return new GatewayRequestError(code, message);
  }
  return new GatewayRequestError('unavailable', 'Gateway unavailable');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
