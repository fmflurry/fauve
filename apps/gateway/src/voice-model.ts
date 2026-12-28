import { createRequire } from 'node:module';
import path from 'node:path';
import { voiceSampleRate } from '@fauve/shared';
import type { VoiceRecognizer } from './voice.js';

type SherpaStream = {
  acceptWaveform(wave: { sampleRate: number; samples: Float32Array }): void;
};
type SherpaRecognizer = {
  createStream(): SherpaStream;
  decodeAsync(stream: SherpaStream): Promise<unknown>;
  getResult(stream: SherpaStream): { text: string };
};
type Sherpa = {
  OfflineRecognizer: { createAsync(config: unknown): Promise<SherpaRecognizer> };
};

const require = createRequire(import.meta.url);

function sherpa(): Sherpa | null {
  try {
    return require('sherpa-onnx-node') as Sherpa;
  } catch {
    return null;
  }
}

export function parakeetLoader(): ((modelDir: string) => Promise<VoiceRecognizer>) | null {
  const runtime = sherpa();
  if (runtime === null) {
    return null;
  }
  return async (modelDir) => {
    const recognizer = await runtime.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: voiceSampleRate, featureDim: 80 },
      modelConfig: {
        transducer: {
          encoder: path.join(modelDir, 'encoder.int8.onnx'),
          decoder: path.join(modelDir, 'decoder.int8.onnx'),
          joiner: path.join(modelDir, 'joiner.int8.onnx'),
        },
        tokens: path.join(modelDir, 'tokens.txt'),
        numThreads: 2,
        provider: 'cpu',
        modelType: 'nemo_transducer',
      },
    });
    return {
      transcribe: async (samples) => {
        const stream = recognizer.createStream();
        stream.acceptWaveform({ sampleRate: voiceSampleRate, samples });
        await recognizer.decodeAsync(stream);
        return recognizer.getResult(stream).text;
      },
    };
  };
}
