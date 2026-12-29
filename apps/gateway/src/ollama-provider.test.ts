import { describe, expect, it } from 'vitest';
import { OllamaModelProvider, parseOllamaNdjson } from './ollama-provider.js';

describe('ollama provider', () => {
  it('reads newline-delimited content and ignores a trailing fragment', () => {
    const parsed = parseOllamaNdjson(
      `${JSON.stringify({ message: { content: 'hel' }, done: false })}\n{"message"`,
    );
    expect(parsed.deltas).toEqual(['hel']);
    expect(parsed.done).toBe(false);
    expect(parsed.rest).toBe('{"message"');
  });

  it('streams a local chat without an API key', async () => {
    let authorization: string | null = null;
    let model = '';
    const { signal } = new AbortController();
    const fetchImpl: typeof fetch = async (_url, init) => {
      expect(init?.signal).toBe(signal);
      authorization = new Headers(init?.headers).get('authorization');
      const parsed: unknown = JSON.parse(String(init?.body));
      if (typeof parsed === 'object' && parsed !== null && 'model' in parsed) {
        model = String(parsed.model);
      }
      const body = [
        JSON.stringify({ message: { content: 'hel' }, done: false }),
        JSON.stringify({ message: { content: 'lo' }, done: true }),
      ].join('\n');
      return new Response(`${body}\n`, { status: 200 });
    };
    const provider = new OllamaModelProvider({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'llama3.2',
      fetchImpl,
    });
    const deltas: string[] = [];
    for await (const delta of provider.complete({
      signal,
      botName: 'Nimbus',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      deltas.push(delta);
    }
    expect(deltas).toEqual(['hel', 'lo']);
    expect(model).toBe('llama3.2');
    expect(authorization).toBeNull();
  });

  it('hides a failed local request', async () => {
    const fetchImpl: typeof fetch = async () => new Response('nope', { status: 500 });
    const provider = new OllamaModelProvider({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'llama3.2',
      fetchImpl,
    });
    await expect(
      provider.complete({ botName: 'Nimbus', messages: [{ role: 'user', content: 'hi' }] }).next(),
    ).rejects.toThrow('Model request failed');
  });
});
