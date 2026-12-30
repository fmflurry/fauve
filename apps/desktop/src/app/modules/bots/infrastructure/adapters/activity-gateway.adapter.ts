import { Injectable, inject } from '@angular/core';
import {
  parseActivityList,
  parseTmuxFrame,
  type ActivityList,
  type TmuxFrame,
  type TmuxInputPart,
} from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { ActivityPort } from '@/modules/bots/core/ports/activity.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

export const tmuxLiveSilenceMs = 45_000;

@Injectable()
export class ActivityGatewayAdapter extends ActivityPort {
  private readonly endpoint = inject(GatewayEndpoint);

  list(): Observable<ActivityList> {
    return defer(() => from(this.endpoint.get('/v1/activity'))).pipe(
      map((payload) => {
        const parsed = parseActivityList(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The activity answer is invalid');
        }
        return parsed.data;
      }),
    );
  }

  send(itemId: string, input: readonly TmuxInputPart[]): Observable<void> {
    return defer(() =>
      from(this.endpoint.post(`/v1/activity/${encodeURIComponent(itemId)}/keys`, { input })),
    ).pipe(map(() => undefined));
  }

  live(itemId: string): Observable<TmuxFrame> {
    return new Observable((subscriber) => {
      const controller = new AbortController();
      let silence: ReturnType<typeof setTimeout> | null = null;
      const heard = (): void => {
        if (silence !== null) {
          clearTimeout(silence);
        }
        silence = setTimeout(() => {
          controller.abort();
          subscriber.error(new GatewayRequestError('unavailable', 'The live view stopped'));
        }, tmuxLiveSilenceMs);
      };
      heard();
      void (async () => {
        const response = await this.endpoint.getStream(
          `/v1/activity/${encodeURIComponent(itemId)}/live`,
          controller.signal,
        );
        if (!response.ok || response.body === null) {
          throw new GatewayRequestError('unavailable', 'The live view is not available');
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) {
            break;
          }
          heard();
          buffer += decoder.decode(chunk.value, { stream: true });
          const events = buffer.split(/\r?\n\r?\n/);
          buffer = events.pop() ?? '';
          for (const event of events) {
            const frame = frameOf(event);
            if (frame !== null) {
              subscriber.next(frame);
            }
          }
        }
        subscriber.complete();
      })().catch((error: unknown) => {
        if (!controller.signal.aborted) {
          subscriber.error(error);
        }
      });
      return () => {
        if (silence !== null) {
          clearTimeout(silence);
        }
        controller.abort();
      };
    });
  }
}

function frameOf(event: string): TmuxFrame | null {
  const data = event
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .join('');
  if (data.length === 0) {
    return null;
  }
  try {
    const parsed = parseTmuxFrame(JSON.parse(data));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
