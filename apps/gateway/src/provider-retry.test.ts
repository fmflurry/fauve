import { describe, expect, it } from 'vitest';
import { LastingProviderError, retryBeforeOutput } from './provider-retry.js';

type Chunk = string | { status: string };

function scripted(...runs: ReadonlyArray<ReadonlyArray<Chunk | Error>>) {
  let started = 0;
  return {
    start: () => {
      const run = runs[started] ?? [];
      started += 1;
      return (async function* () {
        for (const step of run) {
          if (step instanceof Error) {
            throw step;
          }
          yield step;
        }
      })();
    },
    started: () => started,
  };
}

const harmless = (chunk: Chunk): boolean => typeof chunk !== 'string';

async function drain(source: AsyncIterable<Chunk>): Promise<{ chunks: Chunk[]; error: unknown }> {
  const chunks: Chunk[] = [];
  try {
    for await (const chunk of source) {
      chunks.push(chunk);
    }
    return { chunks, error: null };
  } catch (error) {
    return { chunks, error };
  }
}

describe('retryBeforeOutput', () => {
  it('runs again after a failure before any output and returns the second run', async () => {
    const script = scripted([new Error('reset')], ['hello']);
    const retried: number[] = [];
    const result = await drain(
      retryBeforeOutput(script.start, {
        attempts: 2,
        delayMs: 0,
        harmless,
        onRetry: (attempt) => retried.push(attempt),
      }),
    );
    expect(result).toEqual({ chunks: ['hello'], error: null });
    expect(script.started()).toBe(2);
    expect(retried).toEqual([1]);
  });

  it('still runs again after only harmless chunks', async () => {
    const script = scripted([{ status: 'Thinking' }, new Error('reset')], ['hello']);
    const result = await drain(
      retryBeforeOutput(script.start, { attempts: 2, delayMs: 0, harmless }),
    );
    expect(result).toEqual({ chunks: [{ status: 'Thinking' }, 'hello'], error: null });
  });

  it('never replays a run that already wrote', async () => {
    const boom = new Error('dropped');
    const script = scripted(['half a reply', boom], ['again']);
    const result = await drain(
      retryBeforeOutput(script.start, { attempts: 2, delayMs: 0, harmless }),
    );
    expect(result).toEqual({ chunks: ['half a reply'], error: boom });
    expect(script.started()).toBe(1);
  });

  it('gives up after the last attempt with that attempt error', async () => {
    const last = new Error('second');
    const script = scripted([new Error('first')], [last], ['never']);
    const result = await drain(
      retryBeforeOutput(script.start, { attempts: 2, delayMs: 0, harmless }),
    );
    expect(result.error).toBe(last);
    expect(script.started()).toBe(2);
  });

  it('does not retry a lasting failure such as a timeout', async () => {
    const timeout = new LastingProviderError('ACP agent timed out after 1 s');
    const script = scripted([timeout], ['never']);
    const result = await drain(
      retryBeforeOutput(script.start, { attempts: 3, delayMs: 0, harmless }),
    );
    expect(result.error).toBe(timeout);
    expect(script.started()).toBe(1);
  });

  it('does not retry once the turn is stopped, even during the pause', async () => {
    const stop = new AbortController();
    const boom = new Error('reset');
    const script = scripted([boom], ['never']);
    const run = drain(
      retryBeforeOutput(script.start, {
        attempts: 2,
        delayMs: 60_000,
        signal: stop.signal,
        harmless,
        onRetry: () => queueMicrotask(() => stop.abort()),
      }),
    );
    expect(await run).toEqual({ chunks: [], error: boom });
    expect(script.started()).toBe(1);
  });
});
