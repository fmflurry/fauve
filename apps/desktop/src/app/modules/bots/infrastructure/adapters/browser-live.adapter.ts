import { Injectable, inject } from '@angular/core';
import {
  parseBrowserCopyResult,
  parseBrowserFrame,
  parseBrowserTabs,
  type BrowserCopyResult,
  type BrowserInput,
} from '@fauve/shared';
import { Observable } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { BrowserLivePort, type LiveEvent } from '@/modules/bots/core/ports/browser-live.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class BrowserLiveAdapter implements BrowserLivePort {
  private readonly endpoint = inject(GatewayEndpoint);

  live(botId: string): Observable<LiveEvent> {
    return new Observable((subscriber) => {
      const controller = new AbortController();
      void (async () => {
        const response = await this.endpoint.getStream(
          `/v1/bots/${encodeURIComponent(botId)}/browser/live`,
          controller.signal,
        );
        if (!response.ok || response.body === null) {
          const payload: unknown = await response.json().catch(() => null);
          throw new GatewayRequestError(closedCode(payload), closedMessage(payload));
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) {
            break;
          }
          buffer += decoder.decode(chunk.value, { stream: true });
          const events = buffer.split(/\r?\n\r?\n/);
          buffer = events.pop() ?? '';
          for (const event of events) {
            const parsed = readEvent(event);
            if (parsed !== null) {
              subscriber.next(parsed);
            }
          }
        }
        subscriber.complete();
      })().catch((error: unknown) => {
        if (!controller.signal.aborted) {
          subscriber.error(error);
        }
      });
      return () => controller.abort();
    });
  }

  send(botId: string, input: BrowserInput): Observable<void> {
    return new Observable((subscriber) => {
      void this.endpoint
        .post(`/v1/bots/${encodeURIComponent(botId)}/browser/input`, input)
        .then(() => {
          subscriber.next();
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(error));
    });
  }

  copy(
    botId: string,
    request: { readonly cut?: boolean; readonly tabId?: string },
  ): Observable<BrowserCopyResult> {
    return new Observable((subscriber) => {
      void this.endpoint
        .post(`/v1/bots/${encodeURIComponent(botId)}/browser/copy`, request)
        .then((payload) => {
          const parsed = parseBrowserCopyResult(payload);
          if (!parsed.success) {
            throw new Error('The gateway sent an unreadable selection');
          }
          subscriber.next(parsed.data);
          subscriber.complete();
        })
        .catch((error: unknown) => subscriber.error(error));
    });
  }
}

function readEvent(event: string): LiveEvent | null {
  const data = event
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .join('');
  if (data.length === 0) {
    return null;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    return null;
  }
  const frame = parseBrowserFrame(payload);
  if (frame.success) {
    return {
      type: 'frame',
      jpeg: frame.data.jpeg,
      url: frame.data.url ?? null,
      tabId: frame.data.tabId ?? null,
    };
  }
  const tabs = parseBrowserTabs(payload);
  if (tabs.success) {
    return { type: 'tabs', tabs: tabs.data.tabs, activeId: tabs.data.activeId };
  }
  return null;
}

function closedMessage(payload: unknown): string {
  const error =
    typeof payload === 'object' && payload !== null ? Reflect.get(payload, 'error') : null;
  const message =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'message') : null;
  return typeof message === 'string' ? message : 'The live view is not available';
}

function closedCode(payload: unknown): string {
  const error =
    typeof payload === 'object' && payload !== null ? Reflect.get(payload, 'error') : null;
  const code = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : null;
  return code === 'browser_live_unsupported' ? code : 'browser_closed';
}
