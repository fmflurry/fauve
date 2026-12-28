import { describe, expect, it } from 'vitest';
import { EchoModelProvider } from './echo-provider.js';

async function collect(provider: EchoModelProvider, content: string): Promise<string[]> {
  const deltas: string[] = [];
  for await (const delta of provider.complete({
    botName: 'Nimbus',
    messages: [
      { role: 'user', content: 'earlier' },
      { role: 'assistant', content: 'Echo: earlier' },
      { role: 'user', content },
    ],
  })) {
    deltas.push(delta);
  }
  return deltas;
}

describe('EchoModelProvider', () => {
  it('echoes only the latest user message in 8-character slices', async () => {
    const provider = new EchoModelProvider();
    await expect(collect(provider, 'hello fauve')).resolves.toEqual(['Echo: he', 'llo fauv', 'e']);
    await expect(collect(provider, 'hi')).resolves.toEqual(['Echo: hi']);
  });

  it('echoes an empty transcript as a single Echo prefix', async () => {
    const provider = new EchoModelProvider();
    const deltas: string[] = [];
    for await (const delta of provider.complete({ botName: 'Nimbus', messages: [] })) {
      deltas.push(delta);
    }
    expect(deltas).toEqual(['Echo: ']);
  });
});
