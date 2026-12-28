import { describe, expect, it } from 'vitest';
import {
  defaultFallbacks,
  fallBackBeforeOutput,
  golemFallbacks,
  serverFallbacks,
} from './provider-fallback.js';
import { AgentMissingError, AgentSignedOutError, LastingProviderError } from './provider-retry.js';
import { TurnLimitError } from './turn-limits.js';

type Chunk = string | { status: string };

function scripted(runs: ReadonlyArray<ReadonlyArray<Chunk | Error>>) {
  const started: number[] = [];
  return {
    starts: runs.map((run, index) => () => {
      started.push(index);
      return (async function* () {
        for (const step of run) {
          if (step instanceof Error) {
            throw step;
          }
          yield step;
        }
      })();
    }),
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

describe('fallBackBeforeOutput', () => {
  it('moves to the next start when one fails before any output', async () => {
    const script = scripted([[new Error('usage limit')], ['hello from the next agent']]);
    const moved: unknown[] = [];
    const result = await drain(
      fallBackBeforeOutput(script.starts, {
        harmless,
        onFallBack: (error) => moved.push(error),
      }),
    );
    expect(result).toEqual({ chunks: ['hello from the next agent'], error: null });
    expect(script.started()).toEqual([0, 1]);
    expect(moved).toEqual([new Error('usage limit')]);
  });

  it('moves on after only harmless chunks, and past an agent that is not installed', async () => {
    const missing = new AgentMissingError('ACP agent not found');
    const script = scripted([[{ status: 'Thinking' }, missing], ['hello']]);
    const result = await drain(fallBackBeforeOutput(script.starts, { harmless }));
    expect(result).toEqual({ chunks: [{ status: 'Thinking' }, 'hello'], error: null });
  });

  it('never replays a run that already wrote', async () => {
    const dropped = new Error('dropped');
    const script = scripted([['half a reply', dropped], ['again']]);
    const result = await drain(fallBackBeforeOutput(script.starts, { harmless }));
    expect(result).toEqual({ chunks: ['half a reply'], error: dropped });
    expect(script.started()).toEqual([0]);
  });

  it('does not move on after a turn limit or a tool the agent may have run', async () => {
    for (const lasting of [
      new TurnLimitError('The agent was silent for 10 min'),
      new LastingProviderError('ACP agent failed'),
    ]) {
      const script = scripted([[lasting], ['never']]);
      const result = await drain(fallBackBeforeOutput(script.starts, { harmless }));
      expect(result.error).toBe(lasting);
      expect(script.started()).toEqual([0]);
    }
  });

  it('does not move on once the turn is stopped', async () => {
    const stop = new AbortController();
    stop.abort();
    const boom = new Error('aborted');
    const script = scripted([[boom], ['never']]);
    const result = await drain(
      fallBackBeforeOutput(script.starts, { harmless, signal: stop.signal }),
    );
    expect(result.error).toBe(boom);
    expect(script.started()).toEqual([0]);
  });

  it('reads a later start only once the one before it failed', async () => {
    let read = 0;
    const starts = function* () {
      read += 1;
      yield () =>
        (async function* () {
          yield 'first agent answers';
        })();
      read += 1;
      yield () =>
        (async function* () {
          yield 'never';
        })();
    };
    const result = await drain(fallBackBeforeOutput(starts(), { harmless }));
    expect(result).toEqual({ chunks: ['first agent answers'], error: null });
    expect(read).toBe(1);
  });

  it('throws the last error once every start failed', async () => {
    const last = new Error('third');
    const script = scripted([[new Error('first')], [new Error('second')], [last]]);
    const result = await drain(fallBackBeforeOutput(script.starts, { harmless }));
    expect(result.error).toBe(last);
    expect(script.started()).toEqual([0, 1, 2]);
  });
});

describe('fallBackBeforeOutput and a signed-out agent', () => {
  it('moves on at once, and says why before it reads the next start', async () => {
    const signedOut = new AgentSignedOutError('ACP agent is not signed in');
    const seen: unknown[] = [];
    let skip = false;
    const starts = function* () {
      yield () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(signedOut),
        }),
      });
      if (!skip) {
        yield () =>
          (async function* () {
            yield 'never';
          })();
      }
      yield () =>
        (async function* () {
          yield 'another agent answers';
        })();
    };
    const result = await drain(
      fallBackBeforeOutput(starts(), {
        harmless,
        onFallBack: (error) => {
          seen.push(error);
          skip = error instanceof AgentSignedOutError;
        },
      }),
    );
    expect(result).toEqual({ chunks: ['another agent answers'], error: null });
    expect(seen).toEqual([signedOut]);
  });
});

const installed = [
  { id: 'claude', installed: true },
  { id: 'opencode', installed: true },
  { id: 'codex', installed: true },
  { id: 'custom', installed: true },
];
const entry = (agent: string, model: string | null = null, effort: string | null = null) => ({
  agent,
  model,
  effort,
});

describe('defaultFallbacks', () => {
  it('tries the default agent first, then the other installed agents, never the one that failed', () => {
    expect(defaultFallbacks('claude', 'opencode', installed)).toEqual([
      entry('opencode'),
      entry('codex'),
    ]);
    expect(defaultFallbacks('codex', 'opencode', installed)).toEqual([
      entry('opencode'),
      entry('claude'),
    ]);
    expect(defaultFallbacks('opencode', null, installed)).toEqual([
      entry('claude'),
      entry('codex'),
    ]);
  });

  it('lists every installed catalog agent for a golem on the gateway provider', () => {
    expect(defaultFallbacks(null, null, installed)).toEqual([
      entry('claude'),
      entry('opencode'),
      entry('codex'),
    ]);
  });

  it('skips an agent that is not installed and never picks a custom command', () => {
    expect(
      defaultFallbacks('claude', 'codex', [
        { id: 'claude', installed: true },
        { id: 'opencode', installed: false },
        { id: 'codex', installed: false },
        { id: 'custom', installed: true },
      ]),
    ).toEqual([]);
  });
});

describe('serverFallbacks', () => {
  it("reads the owner's list, else none when the older switch is off, else the default list", () => {
    const saved = [entry('codex', 'gpt-5.5', 'high')];
    expect(serverFallbacks({ providerFallbacks: saved }, true)).toBe(saved);
    expect(serverFallbacks({ providerFallbacks: [] }, true)).toEqual([]);
    expect(serverFallbacks({ providerFallbacks: saved, providerFallback: false }, true)).toBe(
      saved,
    );
    expect(serverFallbacks({ providerFallback: false }, true)).toEqual([]);
    expect(serverFallbacks({}, false)).toEqual([]);
    expect(serverFallbacks({}, true)).toBeNull();
    expect(serverFallbacks({ providerFallback: true }, false)).toBeNull();
    expect(serverFallbacks({ providerFallbacks: null, providerFallback: null }, true)).toBeNull();
  });
});

describe('golemFallbacks', () => {
  const server = [entry('opencode', 'opencode-go/kimi', null)];
  const defaults = () => [entry('codex')];
  const golem = (
    providerFallback: boolean | null,
    providerFallbacks: ReturnType<typeof entry>[] | null = null,
  ) => ({ providerFallback, providerFallbacks });

  it("follows the server's list unless the golem has its own or turned fallback off", () => {
    expect(golemFallbacks(golem(null), server, { shared: false, defaults })).toBe(server);
    expect(golemFallbacks(golem(null), null, { shared: false, defaults })).toEqual([
      entry('codex'),
    ]);
    expect(golemFallbacks(golem(false), server, { shared: false, defaults })).toEqual([]);
    const own = [entry('claude', 'sonnet', 'low')];
    expect(golemFallbacks(golem(null, own), server, { shared: false, defaults })).toBe(own);
    expect(golemFallbacks(golem(true, []), server, { shared: false, defaults })).toEqual([]);
    expect(golemFallbacks(golem(true), [], { shared: false, defaults })).toEqual([entry('codex')]);
    expect(golemFallbacks(golem(null), [], { shared: false, defaults })).toEqual([]);
  });

  it('moves a golem shared with a member only when the golem turned fallback on itself', () => {
    expect(golemFallbacks(golem(null), server, { shared: true, defaults })).toEqual([]);
    expect(golemFallbacks(golem(true), server, { shared: true, defaults })).toBe(server);
  });

  it('reads the default list only when it is the one used', () => {
    let read = 0;
    const counted = () => {
      read += 1;
      return [entry('codex')];
    };
    golemFallbacks(golem(null), server, { shared: false, defaults: counted });
    golemFallbacks(golem(false), null, { shared: false, defaults: counted });
    expect(read).toBe(0);
  });
});
