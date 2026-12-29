import { describe, expect, it } from 'vitest';
import { OpenAiCompatibleModelProvider, parseOpenAiSse } from './openai-provider.js';
import { botIntro } from './echo-provider.js';

describe('parseOpenAiSse', () => {
  it('keeps a partial frame and ignores a role-only chunk', () => {
    const chunk =
      'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n' +
      'data: [DONE]\n\n';
    const partial = parseOpenAiSse(chunk.slice(0, 12));
    expect(partial).toEqual({ deltas: [], rest: chunk.slice(0, 12), done: false });
    expect(parseOpenAiSse(partial.rest + chunk.slice(12))).toEqual({
      deltas: ['Hel', 'lo'],
      rest: '',
      done: true,
    });
  });

  it('rejects a data frame that is not JSON', () => {
    expect(() => parseOpenAiSse('data: {nope}\n\n')).toThrow(/invalid model stream/i);
  });
});

describe('OpenAiCompatibleModelProvider', () => {
  it('posts a streaming completion and yields content across split chunks', async () => {
    const calls: { url: string; body: string; authorization: string }[] = [];
    const encoder = new TextEncoder();
    const { signal } = new AbortController();
    const fetchImpl: typeof fetch = async (url, init) => {
      expect(init?.signal).toBe(signal);
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(url),
        body: String(init?.body ?? ''),
        authorization: headers.get('authorization') ?? '',
      });
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\nda'),
          );
          controller.enqueue(
            encoder.encode('ta: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n\n'),
          );
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    };
    const provider = new OpenAiCompatibleModelProvider({
      baseUrl: 'https://example.test/v1/',
      apiKey: 'sk-test-key',
      model: 'local-model',
      fetchImpl,
    });
    const deltas: string[] = [];
    for await (const delta of provider.complete({
      signal,
      botName: 'Nimbus',
      messages: [{ role: 'user', content: 'hello fauve' }],
    })) {
      deltas.push(delta);
    }
    expect(deltas).toEqual(['Hel', 'lo']);
    expect(calls).toEqual([
      {
        url: 'https://example.test/v1/chat/completions',
        authorization: 'Bearer sk-test-key',
        body: JSON.stringify({
          model: 'local-model',
          stream: true,
          messages: [
            { role: 'system', content: botIntro({ botName: 'Nimbus' }) },
            { role: 'user', content: 'hello fauve' },
          ],
        }),
      },
    ]);
  });

  it('fails closed when the request is rejected or the network throws', async () => {
    const denied: typeof fetch = async () => new Response('nope', { status: 401 });
    const provider = new OpenAiCompatibleModelProvider({
      baseUrl: 'https://example.test/v1',
      apiKey: 'sk-test-key',
      model: 'local-model',
      fetchImpl: denied,
    });
    await expect(
      provider.complete({ botName: 'Nimbus', messages: [{ role: 'user', content: 'hi' }] }).next(),
    ).rejects.toThrow(/^Model request failed \(401\)$/);

    const broken: typeof fetch = async () => {
      throw new Error('connect sk-test-key');
    };
    const failing = new OpenAiCompatibleModelProvider({
      baseUrl: 'https://example.test/v1',
      apiKey: 'sk-test-key',
      model: 'local-model',
      fetchImpl: broken,
    });
    await expect(
      failing.complete({ botName: 'Nimbus', messages: [{ role: 'user', content: 'hi' }] }).next(),
    ).rejects.toThrow(/^Model request failed$/);
  });
});
