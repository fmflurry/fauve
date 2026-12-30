import { Injectable, inject } from '@angular/core';
import { parseBotStreamEvent, showsPlacesQuery } from '@fauve/shared';
import { Observable } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { BotEventsPort, type BotEvent } from '@/modules/bots/core/ports/bot-events.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

export const botEventsSilenceMs = 45_000;

@Injectable()
export class BotEventsAdapter implements BotEventsPort {
  private readonly endpoint = inject(GatewayEndpoint);

  events(): Observable<BotEvent> {
    return new Observable((subscriber) => {
      const controller = new AbortController();
      let silence: ReturnType<typeof setTimeout> | null = null;
      const heard = (): void => {
        if (silence !== null) {
          clearTimeout(silence);
        }
        silence = setTimeout(() => {
          controller.abort();
          subscriber.error(new GatewayRequestError('unavailable', 'The live updates stopped'));
        }, botEventsSilenceMs);
      };
      heard();
      void (async () => {
        const response = await this.endpoint.getStream(
          `/v1/events?${showsPlacesQuery}=1`,
          controller.signal,
        );
        if (!response.ok || response.body === null) {
          throw new GatewayRequestError('unavailable', 'The live updates are not available');
        }
        heard();
        subscriber.next({ type: 'open' });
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
            const named = streamEvent(event);
            if (named !== null) {
              subscriber.next(named);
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

function streamEvent(event: string): BotEvent | null {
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
  const parsed = parseBotStreamEvent(payload);
  if (!parsed.success) {
    return null;
  }
  const said = parsed.data;
  switch (said.type) {
    case 'bot.changed':
      return { type: 'changed', botId: said.botId };
    case 'bot.working':
      return { type: 'working', botId: said.botId, working: said.working };
    case 'bot.turns':
      return { ...said, type: 'turns' };
    case 'approval.changed':
      return {
        type: 'approval',
        botId: said.botId,
        approvalId: said.approvalId,
        status: said.status,
      };
    case 'board.changed':
      return { type: 'board', boardId: said.boardId };
    case 'bot.sessions':
      return { type: 'sessions', botId: said.botId };
    case 'plugins.changed':
      return { type: 'plugins' };
    case 'shopping.changed':
      return { type: 'shopping' };
    case 'sketch.changed':
      return { type: 'sketches' };
    case 'channel.changed':
      return { type: 'channel', channelId: said.channelId };
    case 'bot.context':
      return { type: 'context', botId: said.botId, context: said.context };
    case 'bot.computer':
      return { type: 'computer', botId: said.botId, control: said.control };
    case 'activity.changed':
      return { type: 'activity', counts: said };
    case 'bot.show':
      return { type: 'show', place: said.place };
    default:
      return unknownEvent(said);
  }
}

function unknownEvent(event: never): null {
  void event;
  return null;
}
