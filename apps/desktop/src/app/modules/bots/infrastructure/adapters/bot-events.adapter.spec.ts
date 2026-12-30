import { TestBed } from '@angular/core/testing';
import { firstValueFrom, toArray } from 'rxjs';
import { vi } from 'vitest';
import {
  BotEventsAdapter,
  botEventsSilenceMs,
} from '@/modules/bots/infrastructure/adapters/bot-events.adapter';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

function streamResponse(chunks: readonly string[], status = 200): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(new TextEncoder().encode(chunk));
        }
        controller.close();
      },
    }),
    { status, headers: { 'content-type': 'text/event-stream' } },
  );
}

function adapter(response: () => Response, paths: string[] = []): BotEventsAdapter {
  TestBed.configureTestingModule({
    providers: [
      BotEventsAdapter,
      {
        provide: GatewayEndpoint,
        useValue: {
          getStream: async (path: string) => {
            paths.push(path);
            return response();
          },
        },
      },
    ],
  });
  return TestBed.inject(BotEventsAdapter);
}

describe('BotEventsAdapter', () => {
  it('says the stream is open, then names each changed golem, across split chunks', async () => {
    const events = adapter(() =>
      streamResponse([
        ': open\n\n',
        'data: {"type":"bot.changed","bo',
        'tId":"bot-a"}\n\n: ping\n\ndata: {"type":"bot.future"}\n\ndata: not json\n\n',
        'data: {"type":"bot.changed","botId":"bot-b"}\n\n',
      ]),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'changed', botId: 'bot-a' },
      { type: 'changed', botId: 'bot-b' },
    ]);
  });

  it('tells the gateway that this app can open places, and passes on what the golem shows', async () => {
    const paths: string[] = [];
    const place = { kind: 'boards', id: '11111111-2222-4333-8444-555555555555' };
    const events = adapter(
      () =>
        streamResponse([
          `data: ${JSON.stringify({ type: 'bot.show', botId: 'moss', place })}\n\n`,
          'data: {"type":"bot.show","botId":"moss","place":{"kind":"secrets","id":null}}\n\n',
        ]),
      paths,
    ).events();
    expect(await firstValueFrom(events.pipe(toArray()))).toContainEqual({ type: 'show', place });
    expect(paths).toEqual(['/v1/events?places=1']);
  });

  it('says when a golem starts or stops working, and skips one missing its state', async () => {
    const events = adapter(() =>
      streamResponse([
        ': open\n\n',
        'data: {"type":"bot.working","botId":"bot-a","working":true}\n\n',
        'data: {"type":"bot.working","botId":"bot-b"}\n\n',
        'data: {"type":"bot.working","botId":"bot-a","working":false}\n\n',
      ]),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'working', botId: 'bot-a', working: true },
      { type: 'working', botId: 'bot-a', working: false },
    ]);
  });

  it('keeps approval and reply identifiers and the gateway verdict on the live stream', async () => {
    const reply = { turnId: 't', messageId: 'm', notify: false };
    const base = { type: 'bot.turns', botId: 'a', turns: [] };
    const events = adapter(() =>
      streamResponse([
        `data: ${JSON.stringify({ ...base, approvalId: 'card' })}\n\n`,
        `data: ${JSON.stringify({ ...base, reply })}\n\n`,
      ]),
    ).events();
    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'turns', botId: 'a', turns: [], approvalId: 'card' },
      { type: 'turns', botId: 'a', turns: [], reply },
    ]);
  });

  it('names a changed board', async () => {
    const events = adapter(() =>
      streamResponse([': open\n\n', 'data: {"type":"board.changed","boardId":"shop"}\n\n']),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'board', boardId: 'shop' },
    ]);
  });

  it('names a changed approval for real-time multi-device sync', async () => {
    const approvalId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const events = adapter(() =>
      streamResponse([
        ': open\n\n',
        `data: ${JSON.stringify({ type: 'approval.changed', botId: 'bot-a', approvalId, status: 'approved' })}\n\n`,
      ]),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'approval', botId: 'bot-a', approvalId, status: 'approved' },
    ]);
  });

  it('parses CRLF-delimited live stream frames across chunks', async () => {
    const events = adapter(() =>
      streamResponse([
        ': open\r\n\r\n',
        'data: {"type":"bot.changed","botId":"bot-a"}\r\n\r',
        '\ndata: {"type":"board.changed","boardId":"shop"}\r\n\r\n',
      ]),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'changed', botId: 'bot-a' },
      { type: 'board', boardId: 'shop' },
    ]);
  });

  it('names a changed channel', async () => {
    const events = adapter(() =>
      streamResponse([': open\n\n', 'data: {"type":"channel.changed","channelId":"c1"}\n\n']),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'channel', channelId: 'c1' },
    ]);
  });

  it('hands over a golem machine control, so every chat shows its emergency stop', async () => {
    const control = { computer: { id: 'mac-1', name: 'MacBook' }, active: true, stopped: false };
    const events = adapter(() =>
      streamResponse([
        ': open\n\n',
        `data: ${JSON.stringify({ type: 'bot.computer', botId: 'bot-a', control })}\n\n`,
      ]),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'computer', botId: 'bot-a', control },
    ]);
  });

  it('hands over the background work counts the owner hears (ADR 0266)', async () => {
    const counts = {
      type: 'activity.changed',
      golems: [{ botId: 'bot-a', running: 2 }],
      other: 1,
    } as const;
    const events = adapter(() =>
      streamResponse([': open\n\n', `data: ${JSON.stringify(counts)}\n\n`]),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'activity', counts },
    ]);
  });

  it('hands over a golem context gauge, filling what an older gateway leaves out', async () => {
    const events = adapter(() =>
      streamResponse([
        ': open\n\n',
        'data: {"type":"bot.context","botId":"bot-a","context":{"usedTokens":48000}}\n\n',
      ]),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      {
        type: 'context',
        botId: 'bot-a',
        context: {
          usedTokens: 48_000,
          budgetTokens: 50_000,
          windowTokens: null,
          threshold: 80,
          autoCompact: true,
          compacting: false,
          lastCompactedAt: null,
          lastError: null,
          canCompact: true,
        },
      },
    ]);
  });

  it('says a sketch changed, naming none', async () => {
    const events = adapter(() =>
      streamResponse([': open\n\n', 'data: {"type":"sketch.changed"}\n\n']),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'sketches' },
    ]);
  });

  it('names a golem whose sessions changed', async () => {
    const events = adapter(() =>
      streamResponse([': open\n\n', 'data: {"type":"bot.sessions","botId":"bot-a"}\n\n']),
    ).events();

    expect(await firstValueFrom(events.pipe(toArray()))).toEqual([
      { type: 'open' },
      { type: 'sessions', botId: 'bot-a' },
    ]);
  });

  it('fails when the gateway refuses the stream', async () => {
    const events = adapter(() =>
      streamResponse(['{"error":{"code":"unauthorized"}}'], 401),
    ).events();

    await expect(firstValueFrom(events.pipe(toArray()))).rejects.toThrow(
      'The live updates are not available',
    );
  });

  it('fails a stream that falls silent, and keeps one the pings keep alive', async () => {
    vi.useFakeTimers();
    try {
      let push: (text: string) => void = () => undefined;
      const events = adapter(
        () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                push = (text) => controller.enqueue(new TextEncoder().encode(text));
                push(': open\n\n');
              },
            }),
            { status: 200 },
          ),
      ).events();
      const seen: string[] = [];
      let failure: unknown = null;
      const subscription = events.subscribe({
        next: (event) => seen.push(event.type),
        error: (error: unknown) => (failure = error),
      });
      await vi.advanceTimersByTimeAsync(botEventsSilenceMs - 1_000);
      push(': ping\n\n');
      await vi.advanceTimersByTimeAsync(botEventsSilenceMs - 1_000);
      expect(failure).toBeNull();

      await vi.advanceTimersByTimeAsync(1_000);

      expect(seen).toEqual(['open']);
      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe('The live updates stopped');
      subscription.unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails a request that never answers', async () => {
    vi.useFakeTimers();
    try {
      TestBed.configureTestingModule({
        providers: [
          BotEventsAdapter,
          { provide: GatewayEndpoint, useValue: { getStream: () => new Promise(() => undefined) } },
        ],
      });
      let failure: unknown = null;
      TestBed.inject(BotEventsAdapter)
        .events()
        .subscribe({ error: (error: unknown) => (failure = error) });

      await vi.advanceTimersByTimeAsync(botEventsSilenceMs);

      expect((failure as Error | null)?.message).toBe('The live updates stopped');
    } finally {
      vi.useRealTimers();
    }
  });
});
