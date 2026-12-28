import { describe, expect, it } from 'vitest';
import { defaultSpeech, speechSampleRate } from '@fauve/shared';
import { createKokoro } from './kokoro.js';
const root = process.env['FAUVE_KOKORO_ROOT'];
describe('Kokoro', () => {
  it('never downloads on warm-up', async () => {
    const engine = createKokoro('/missing-voice-models');
    engine.warm();
    expect(['unsupported', 'missing']).toContain(engine.status().state);
    expect(
      await engine.synthesize({ ...defaultSpeech, text: 'Bonjour.' }, new AbortController().signal),
    ).toEqual({ kind: 'not_ready' });
  });
  it.skipIf(!root)(
    'generates French PCM with a shorter duration at higher speed',
    async () => {
      const engine = createKokoro(root!);
      const duration = async (rate: number) => {
        const result = await engine.synthesize(
          { ...defaultSpeech, text: 'Bonjour, je suis à votre écoute.', rate },
          new AbortController().signal,
        );
        if (result.kind !== 'ok') throw new Error(result.kind);
        expect(result.value.some((byte) => byte !== 0)).toBe(true);
        return result.value.length / (2 * speechSampleRate);
      };
      expect(await duration(0.8)).toBeGreaterThan(await duration(1.3));
    },
    30000,
  );
});
