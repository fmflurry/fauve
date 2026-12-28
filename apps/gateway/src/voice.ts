import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { voiceMaxBytes, type VoiceStatus } from '@fauve/shared';

export type VoiceAsset = {
  readonly url: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly folder: string;
  readonly files: readonly string[];
};

export const parakeetAsset: VoiceAsset = {
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2',
  sha256: '1495e91b59d7fc53ddca91f3431758ec99f8fa253fdb0e1e851be0f72b14b0f9',
  bytes: 487_211_443,
  folder: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
  files: ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'],
};

export type VoiceRecognizer = {
  transcribe(samples: Float32Array): Promise<string>;
};

export type VoiceOutcome =
  | { readonly kind: 'ok'; readonly text: string }
  | { readonly kind: 'not_ready' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'failed' };

export type Voice = {
  status(): VoiceStatus;
  warm(): void;
  install(): VoiceStatus;
  transcribe(pcm: Buffer): Promise<VoiceOutcome>;
};

export type VoiceOptions = ModelOptions<VoiceRecognizer>;
type ModelOptions<Model> = {
  readonly root: string;
  readonly load: ((modelDir: string) => Promise<Model>) | null;
  readonly asset?: VoiceAsset;
  readonly fetch?: typeof fetch;
  readonly extract?: (archive: string, into: string) => Promise<void>;
  readonly idleMs?: number;
  readonly stallMs?: number;
  readonly maxWaiting?: number;
  readonly log?: (line: string) => void;
};

const defaultIdleMs = 5 * 60_000;
const defaultMaxWaiting = 2;
const defaultStallMs = 60_000;

class InstallError extends Error {}

function untar(archive: string, into: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('tar', ['-xjf', archive, '-C', into], { timeout: 10 * 60_000 }, (error) => {
      if (error) {
        reject(new InstallError('The model archive could not be unpacked'));
      } else {
        resolve();
      }
    });
  });
}

export function createSpeechModel<Model>(options: ModelOptions<Model>) {
  const asset = options.asset ?? parakeetAsset;
  const modelDir = path.join(options.root, asset.folder);
  const fetchFile = options.fetch ?? fetch;
  const extract = options.extract ?? untar;
  const idleMs = options.idleMs ?? defaultIdleMs;
  const maxWaiting = options.maxWaiting ?? defaultMaxWaiting;
  const stallMs = options.stallMs ?? defaultStallMs;

  let installing = false;
  let progress = 0;
  let failure: string | null = null;
  let cached: Promise<Model> | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let waiting = 0;

  const installed = (): boolean =>
    asset.files.every((file) => existsSync(path.join(modelDir, file)));

  function status(): VoiceStatus {
    if (options.load === null) {
      return { state: 'unsupported', progress: null, message: null };
    }
    if (installing) {
      return { state: 'installing', progress, message: null };
    }
    if (installed()) {
      return { state: 'ready', progress: null, message: null };
    }
    if (failure !== null) {
      return { state: 'failed', progress: null, message: failure };
    }
    return { state: 'missing', progress: null, message: null };
  }

  async function download(archive: string): Promise<void> {
    const stalled = new AbortController();
    let quiet = setTimeout(() => stalled.abort(), stallMs);
    const heard = (): void => {
      clearTimeout(quiet);
      quiet = setTimeout(() => stalled.abort(), stallMs);
    };
    try {
      const response = await fetchFile(asset.url, { signal: stalled.signal });
      if (!response.ok || response.body === null) {
        throw new InstallError('The model could not be downloaded');
      }
      const hash = createHash('sha256');
      let received = 0;
      const counted = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          heard();
          received += chunk.length;
          if (received > asset.bytes) {
            done(new InstallError('The downloaded model is not the expected file'));
            return;
          }
          hash.update(chunk);
          progress = received / asset.bytes;
          done(null, chunk);
        },
      });
      await pipeline(
        Readable.fromWeb(response.body as WebStream),
        counted,
        createWriteStream(archive),
      );
      if (hash.digest('hex') !== asset.sha256) {
        throw new InstallError('The downloaded model is not the expected file');
      }
    } catch (error) {
      if (stalled.signal.aborted) {
        throw new InstallError('The model could not be downloaded');
      }
      throw error;
    } finally {
      clearTimeout(quiet);
    }
  }

  async function runInstall(): Promise<void> {
    const archive = path.join(options.root, 'model.tar.bz2.part');
    const unpacked = path.join(options.root, 'unpacking');
    try {
      await mkdir(options.root, { recursive: true });
      await rm(unpacked, { recursive: true, force: true });
      await download(archive);
      await mkdir(unpacked);
      await extract(archive, unpacked);
      const folder = path.join(unpacked, asset.folder);
      if (!asset.files.every((file) => existsSync(path.join(folder, file)))) {
        throw new InstallError('The downloaded model is incomplete');
      }
      await rm(modelDir, { recursive: true, force: true });
      await rename(folder, modelDir);
      failure = null;
      options.log?.('voice: model installed');
    } catch (error) {
      failure = error instanceof InstallError ? error.message : 'The model could not be installed';
      options.log?.(
        `voice: model install failed: ${error instanceof Error ? error.message : failure}`,
      );
    } finally {
      await rm(archive, { force: true }).catch(() => undefined);
      await rm(unpacked, { recursive: true, force: true }).catch(() => undefined);
      installing = false;
      progress = 0;
    }
  }

  function install(): VoiceStatus {
    if (options.load !== null && !installing && !installed()) {
      installing = true;
      progress = 0;
      failure = null;
      void runInstall();
    }
    return status();
  }

  function loaded(load: (modelDir: string) => Promise<Model>): Promise<Model> {
    if (cached === null) {
      const loading = load(modelDir);
      cached = loading;
      loading.catch(() => {
        if (cached === loading) {
          cached = null;
        }
      });
    }
    return cached;
  }

  function restIdle(): void {
    if (idle !== null) {
      clearTimeout(idle);
    }
    idle = setTimeout(() => {
      if (waiting === 0) cached = null;
      idle = null;
    }, idleMs);
    idle.unref();
  }

  async function run<T>(task: (model: Model) => Promise<T>, failureMessage: string) {
    const load = options.load;
    if (load === null || installing || !installed()) return { kind: 'not_ready' } as const;
    if (waiting > maxWaiting) return { kind: 'busy' } as const;
    waiting += 1;
    const turn = queue.then(async () => {
      try {
        const model = await loaded(load);
        return { kind: 'ok', value: await task(model) } as const;
      } catch {
        options.log?.(failureMessage);
        return { kind: 'failed' } as const;
      } finally {
        waiting -= 1;
        restIdle();
      }
    });
    queue = turn;
    return turn;
  }

  function warm(): void {
    if (!options.load || status().state !== 'ready') return;
    void loaded(options.load).then(restIdle, () => options.log?.('voice: warm-up failed'));
  }

  return { status, install, warm, run };
}

export function createVoice(options: VoiceOptions): Voice {
  const { status, install, warm, run } = createSpeechModel(options);
  async function transcribe(pcm: Buffer): Promise<VoiceOutcome> {
    if (status().state !== 'ready') return { kind: 'not_ready' };
    if (pcm.length === 0 || pcm.length % 2 !== 0 || pcm.length > voiceMaxBytes) {
      return { kind: 'invalid' };
    }
    const samples = new Float32Array(pcm.length / 2);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = pcm.readInt16LE(index * 2) / 32768;
    }

    const result = await run(
      (model) => model.transcribe(samples),
      'voice: a recording could not be written',
    );
    return result.kind === 'ok' ? { kind: 'ok', text: result.value.trim() } : result;
  }
  return { status, install, warm, transcribe };
}
