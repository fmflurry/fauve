import { createRequire } from 'node:module';
import path from 'node:path';
import { speechSampleRate, type SpeechRequest } from '@fauve/shared';
import { createSpeechModel, type VoiceAsset } from './voice.js';

export const kokoroAsset: VoiceAsset = {
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2',
  sha256: '60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4',
  bytes: 349_886_476,
  folder: 'kokoro-multi-lang-v1_0',
  files: ['model.onnx', 'voices.bin', 'tokens.txt'],
};

// Speaker indices from this archive's ONNX id2speaker metadata.
const speakers = { ff_siwis: 30, bf_emma: 21, bm_george: 26 };
type Synthesizer = (request: SpeechRequest) => Promise<Buffer>;
type Runtime = {
  OfflineTts: {
    createAsync(config: unknown): Promise<{
      sampleRate: number;
      generateAsync(input: unknown): Promise<{ samples: Float32Array }>;
    }>;
  };
};

function loader(): ((dir: string) => Promise<Synthesizer>) | null {
  const require = createRequire(import.meta.url);
  try {
    require.resolve('piper-phonemize');
    const { OfflineTts } = require('sherpa-onnx-node') as Runtime;
    return async (dir) => {
      const { phonemizeToString } = require('piper-phonemize') as {
        phonemizeToString(text: string, language: string): string[] | null;
      };
      const tts = await OfflineTts.createAsync({
        model: {
          kokoro: {
            model: path.join(dir, 'model.onnx'),
            voices: path.join(dir, 'voices.bin'),
            tokens: path.join(dir, 'tokens.txt'),
          },
          numThreads: 4,
          provider: 'cpu',
        },
      });
      if (tts.sampleRate !== speechSampleRate) throw new Error('Unsupported Kokoro sample rate');
      return async ({ text, rate, voice }) => {
        const lines = phonemizeToString(text, 'fr');
        if (!lines?.length) throw new Error('No speech');
        const phonemeCodepoints = lines.map((line) =>
          Array.from(line.replaceAll('-', ' '), (ch) => ch.codePointAt(0)!),
        );
        // Number expansion can make short inputs exceed the model's 510-token context.
        if (phonemeCodepoints.reduce((count, row) => count + row.length, 0) > 500)
          throw new Error('Speech input too long');
        const { samples } = await tts.generateAsync({
          text: '',
          generationConfig: { sid: speakers[voice], speed: rate, phonemeCodepoints },
        });
        if (!samples.length) throw new Error('Empty speech');
        const pcm = Buffer.alloc(samples.length * 2);
        for (let i = 0; i < samples.length; i++)
          pcm.writeInt16LE(Math.round(Math.min(1, Math.max(-1, samples[i]!)) * 32767), i * 2);
        return pcm;
      };
    };
  } catch {
    return null;
  }
}

export function createKokoro(root: string) {
  const { status, install, warm, run } = createSpeechModel({
    root: path.join(root, 'kokoro'),
    asset: kokoroAsset,
    load: loader(),
  });
  return {
    status,
    install,
    warm,
    synthesize: (request: SpeechRequest, signal: AbortSignal) =>
      run((model) => {
        signal.throwIfAborted();
        return model(request);
      }, 'Kokoro synthesis failed'),
  };
}
export type Kokoro = ReturnType<typeof createKokoro>;
