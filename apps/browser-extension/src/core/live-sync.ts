import { parseBotStreamEvent, type ApprovalEventStatus, type BotStreamEvent } from '@fauve/shared';
import { GatewayError } from './gateway-client';
import { retryDelayMs } from './tab-link';

export const eventsIdleMs = 45_000;

export function consumeBotEvents(buffer: string): {
  readonly events: BotStreamEvent[];
  readonly rest: string;
} {
  const separator = '\n\n';
  const end = buffer.lastIndexOf(separator);
  if (end === -1) {
    return { events: [], rest: buffer };
  }
  const events: BotStreamEvent[] = [];
  for (const frame of buffer.slice(0, end).split(separator)) {
    const data = frame
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trim())
      .join('\n');
    if (data.length === 0) {
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      continue;
    }
    const parsed = parseBotStreamEvent(value);
    if (parsed.success) {
      events.push(parsed.data);
    }
  }
  return { events, rest: buffer.slice(end + separator.length) };
}

export async function readBotEvents(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: BotStreamEvent) => void,
  idleMs: number = eventsIdleMs,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const idle = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new GatewayError(0, 'stream_idle', 'The gateway stopped answering')),
          idleMs,
        );
      });
      const chunk = await Promise.race([reader.read(), idle]).finally(() => clearTimeout(timer));
      if (chunk.done) {
        return;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      const read = consumeBotEvents(buffer);
      buffer = read.rest;
      read.events.forEach(onEvent);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export type LiveSyncClient = {
  openEvents(
    signal: AbortSignal,
    onEvent: (event: BotStreamEvent) => void,
    onOpen: () => void,
  ): Promise<void>;
};

export type LiveSyncState = 'connecting' | 'live' | 'offline';

export async function runLiveSync(options: {
  readonly client: LiveSyncClient;
  readonly signal: AbortSignal;
  readonly onEvent: (event: BotStreamEvent) => void;
  readonly onOpen: () => void;
  readonly onState: (state: LiveSyncState) => void;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<void> {
  const sleep =
    options.sleep ??
    ((ms: number, signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(done, ms);
        function done(): void {
          clearTimeout(timer);
          signal.removeEventListener('abort', done);
          resolve();
        }
        signal.addEventListener('abort', done, { once: true });
      }));
  let attempt = 0;
  while (!options.signal.aborted) {
    options.onState('connecting');
    try {
      await options.client.openEvents(options.signal, options.onEvent, () => {
        attempt = 0;
        options.onState('live');
        options.onOpen();
      });
    } catch (error) {
      if (error instanceof GatewayError && error.status === 401) {
        options.onState('offline');
        return;
      }
    }
    if (options.signal.aborted) {
      return;
    }
    options.onState('offline');
    await sleep(retryDelayMs(attempt), options.signal);
    attempt += 1;
  }
}

export type LiveAction =
  | { readonly kind: 'reload' }
  | { readonly kind: 'working'; readonly working: boolean }
  | { readonly kind: 'bots' }
  | {
      readonly kind: 'approval';
      readonly approvalId: string;
      readonly status: ApprovalEventStatus;
    }
  | { readonly kind: 'none' };

export function liveAction(
  event: BotStreamEvent,
  shownBotId: string | null,
  knownBotIds: readonly string[],
): LiveAction {
  if (event.type === 'bot.changed') {
    if (!knownBotIds.includes(event.botId)) {
      return { kind: 'bots' };
    }
    return event.botId === shownBotId ? { kind: 'reload' } : { kind: 'none' };
  }
  if (event.type === 'bot.working' && event.botId === shownBotId) {
    return { kind: 'working', working: event.working };
  }
  if (event.type === 'approval.changed' && event.botId === shownBotId) {
    return { kind: 'approval', approvalId: event.approvalId, status: event.status };
  }
  return { kind: 'none' };
}
