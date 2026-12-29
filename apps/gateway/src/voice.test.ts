import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { voiceMaxBytes } from '@fauve/shared';
import {
  createVoice,
  parakeetAsset,
  type Voice,
  type VoiceAsset,
  type VoiceOptions,
  type VoiceRecognizer,
} from './voice.js';
import { parakeetLoader } from './voice-model.js';

const archive = Buffer.from('a small stand-in for the model archive');
const asset: VoiceAsset = {
  url: 'https://models.example/model.tar.bz2',
  sha256: createHash('sha256').update(archive).digest('hex'),
  bytes: archive.length,
  folder: 'model',
  files: ['encoder.onnx', 'tokens.txt'],
};

let root = '';
afterEach(async () => {
  vi.useRealTimers();
  if (root !== '') {
    await rm(root, { recursive: true, force: true });
    root = '';
  }
});

async function unpack(_archive: string, into: string, files = asset.files): Promise<void> {
  await mkdir(path.join(into, asset.folder), { recursive: true });
  for (const file of files) {
    await writeFile(path.join(into, asset.folder, file), 'x');
  }
}

const serves =
  (body: Buffer, status = 200): typeof fetch =>
  async () =>
    new Response(new Uint8Array(body), { status });

const echo: VoiceRecognizer = {
  transcribe: async (samples) => ` ${samples.length} samples `,
};

async function voice(extra: Partial<VoiceOptions> = {}): Promise<{ voice: Voice; logs: string[] }> {
  root = await mkdtemp(path.join(tmpdir(), 'fauve-voice-'));
  const logs: string[] = [];
  return {
    logs,
    voice: createVoice({
      root: path.join(root, 'voice'),
      load: async () => echo,
      asset,
      fetch: serves(archive),
      extract: unpack,
      log: (line) => logs.push(line),
      ...extra,
    }),
  };
}

async function settled(target: Voice): Promise<void> {
  await vi.waitFor(() => {
    expect(target.status().state).not.toBe('installing');
  });
}

async function installed(extra: Partial<VoiceOptions> = {}): Promise<{
  voice: Voice;
  logs: string[];
}> {
  const made = await voice(extra);
  made.voice.install();
  await settled(made.voice);
  expect(made.voice.status().state).toBe('ready');
  return made;
}

const sound = (samples: number): Buffer => Buffer.alloc(samples * 2);

describe('the speech model', () => {
  it('shares a call warm-up with the first recording without decoding silence', async () => {
    const load = vi.fn(async () => echo);
    const made = await installed({ load });
    made.voice.warm();
    made.voice.warm();
    expect(load).toHaveBeenCalledTimes(1);
    expect(await made.voice.transcribe(sound(4))).toEqual({ kind: 'ok', text: '4 samples' });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('pins the Parakeet archive by size and hash, over https', () => {
    expect(parakeetAsset.url).toMatch(/^https:\/\/github\.com\/k2-fsa\/sherpa-onnx\//);
    expect(parakeetAsset.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(parakeetAsset.bytes).toBeGreaterThan(0);
    expect(Object.keys(parakeetAsset.fallback ?? {}).sort()).toEqual(
      [...parakeetAsset.files].sort(),
    );
    for (const [file, pin] of Object.entries(parakeetAsset.fallback ?? {})) {
      expect(pin.url).toMatch(
        /^https:\/\/huggingface\.co\/csukuangfj\/[^/]+\/resolve\/[0-9a-f]{40}\//,
      );
      expect(pin.url.endsWith('/' + file)).toBe(true);
      expect(pin.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(pin.bytes).toBeGreaterThan(0);
    }
  });

  const fallback = Object.fromEntries(
    asset.files.map((file) => [
      file,
      {
        url: 'https://mirror.example/' + file,
        bytes: file.length,
        sha256: createHash('sha256').update(file).digest('hex'),
      },
    ]),
  );

  it.each(['resized', 'replaced', 'removed', 'offline'])(
    'installs verified files if the upstream archive is %s',
    async (reason) => {
      const extract = vi.fn(unpack);
      const cancel = vi.fn();
      const fetchFile = vi.fn<typeof fetch>(async (url) => {
        if (url === asset.url) {
          if (reason === 'offline') throw new TypeError('fetch failed');
          if (reason === 'removed') return new Response(null, { status: 404 });
          if (reason === 'resized')
            return new Response(new ReadableStream({ cancel }), {
              headers: { 'content-length': String(asset.bytes + 1) },
            });
          return new Response(new Uint8Array(archive.length));
        }
        return new Response(String(url).split('/').pop());
      });
      const made = await installed({ asset: { ...asset, fallback }, fetch: fetchFile, extract });
      if (reason === 'resized') expect(cancel).toHaveBeenCalledOnce();
      expect(extract).not.toHaveBeenCalled();
      expect(fetchFile).toHaveBeenCalledTimes(3);
      for (const file of asset.files) {
        expect(await readFile(path.join(root, 'voice', asset.folder, file), 'utf8')).toBe(file);
      }
      expect(await readdir(path.join(root, 'voice'))).toEqual([asset.folder]);
      expect(made.voice.install().state).toBe('ready');
    },
  );

  it('never promotes a partial fallback or unverified file', async () => {
    const fetchFile: typeof fetch = async (url) =>
      url === asset.url
        ? new Response(null, { status: 404 })
        : new Response(String(url).endsWith('tokens.txt') ? 'bad-tokens' : 'encoder.onnx');
    const made = await voice({ asset: { ...asset, fallback }, fetch: fetchFile });
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.status().message).toBe('The downloaded model is not the expected file');
    expect(await readdir(path.join(root, 'voice'))).toEqual([]);
  });

  it('never requests a fallback when the archive matches', async () => {
    const fetched = vi.fn(serves(archive));
    await installed({ asset: { ...asset, fallback }, fetch: fetched });
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('is missing until someone installs it', async () => {
    const made = await voice();
    expect(made.voice.status()).toEqual({ state: 'missing', progress: null, message: null });
    expect(await made.voice.transcribe(sound(10))).toEqual({ kind: 'not_ready' });
  });

  it('cannot be installed on a host that cannot run it', async () => {
    const fetched = vi.fn(serves(archive));
    const made = await voice({ load: null, fetch: fetched });
    expect(made.voice.install().state).toBe('unsupported');
    expect(await made.voice.transcribe(sound(10))).toEqual({ kind: 'not_ready' });
    expect(fetched).not.toHaveBeenCalled();
  });

  it('downloads, checks and unpacks the model, and leaves nothing else behind', async () => {
    const made = await voice();
    expect(made.voice.install()).toEqual({ state: 'installing', progress: 0, message: null });
    await settled(made.voice);
    expect(made.voice.status()).toEqual({ state: 'ready', progress: null, message: null });
    expect(await readdir(path.join(root, 'voice'))).toEqual(['model']);
    expect(made.logs).toContain('voice: model installed');
  });

  it('downloads once when asked twice, and not at all once installed', async () => {
    const fetched = vi.fn(serves(archive));
    const made = await voice({ fetch: fetched });
    made.voice.install();
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.install().state).toBe('ready');
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('refuses a download whose content is not the pinned one', async () => {
    const other = Buffer.from(archive);
    other[0] = other[0] === 0 ? 1 : 0;
    const extract = vi.fn(unpack);
    const made = await voice({ fetch: serves(other), extract });
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.status()).toEqual({
      state: 'failed',
      progress: null,
      message: 'The downloaded model is not the expected file',
    });
    expect(extract).not.toHaveBeenCalled();
    expect(await readdir(path.join(root, 'voice'))).toEqual([]);
  });

  it('stops a download that runs longer than the pinned size', async () => {
    const made = await voice({ fetch: serves(Buffer.concat([archive, archive])) });
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.status().message).toBe('The downloaded model is not the expected file');
    expect(await readdir(path.join(root, 'voice'))).toEqual([]);
  });

  it('says so when the download is refused', async () => {
    const made = await voice({ fetch: serves(Buffer.alloc(0), 404) });
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.status().message).toBe('The model could not be downloaded');
  });

  it('refuses an archive that lacks a model file', async () => {
    const made = await voice({
      extract: (file, into) => unpack(file, into, ['tokens.txt']),
    });
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.status().message).toBe('The downloaded model is incomplete');
    expect(existsSync(path.join(root, 'voice', 'model'))).toBe(false);
  });

  it('never shows a path of the host in the reason', async () => {
    const made = await voice({
      extract: async () => {
        throw new Error(`ENOSPC: no space left, write '${root}/voice/unpacking'`);
      },
    });
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.status().message).toBe('The model could not be installed');
    expect(made.logs.some((line) => line.includes('ENOSPC'))).toBe(true);
  });

  it('fails the install, and keeps running, when the archive cannot be written', async () => {
    const made = await voice();
    await mkdir(path.join(root, 'voice', 'model.tar.bz2.part'), { recursive: true });
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.status()).toEqual({
      state: 'failed',
      progress: null,
      message: 'The model could not be installed',
    });
  });

  it('gives up a download that goes silent', async () => {
    const silent = (async (_url: unknown, init?: RequestInit) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(archive.subarray(0, 4)));
            init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
          },
        }),
      )) as typeof fetch;
    const made = await voice({ fetch: silent, stallMs: 20 });
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.status().message).toBe('The model could not be downloaded');
    expect(existsSync(path.join(root, 'voice', 'model.tar.bz2.part'))).toBe(false);
  });

  it('can be installed again after a failure', async () => {
    let body = Buffer.from('wrong');
    const made = await voice({
      fetch: (async () => new Response(new Uint8Array(body))) as typeof fetch,
    });
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.status().state).toBe('failed');
    body = archive;
    made.voice.install();
    await settled(made.voice);
    expect(made.voice.status().state).toBe('ready');
  });
});

describe('writing a recording', () => {
  it('hands the model the samples and trims what it wrote', async () => {
    const heard: Float32Array[] = [];
    const made = await installed({
      load: async () => ({
        transcribe: async (samples) => {
          heard.push(samples);
          return '  Hello there. ';
        },
      }),
    });
    const pcm = Buffer.alloc(6);
    pcm.writeInt16LE(-32768, 0);
    pcm.writeInt16LE(0, 2);
    pcm.writeInt16LE(16384, 4);
    expect(await made.voice.transcribe(pcm)).toEqual({ kind: 'ok', text: 'Hello there.' });
    expect(Array.from(heard[0] ?? [])).toEqual([-1, 0, 0.5]);
  });

  it('refuses an empty, odd or over-long recording', async () => {
    const made = await installed();
    expect(await made.voice.transcribe(Buffer.alloc(0))).toEqual({ kind: 'invalid' });
    expect(await made.voice.transcribe(Buffer.alloc(3))).toEqual({ kind: 'invalid' });
    expect(await made.voice.transcribe(Buffer.alloc(voiceMaxBytes + 2))).toEqual({
      kind: 'invalid',
    });
  });

  it('loads the model once for several recordings', async () => {
    const load = vi.fn(async () => echo);
    const made = await installed({ load });
    await made.voice.transcribe(sound(4));
    expect(await made.voice.transcribe(sound(8))).toEqual({ kind: 'ok', text: '8 samples' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(path.join(root, 'voice', 'model'));
  });

  it('writes one recording at a time and turns away a long queue', async () => {
    let running = 0;
    let most = 0;
    const release: (() => void)[] = [];
    const made = await installed({
      maxWaiting: 1,
      load: async () => ({
        transcribe: async () => {
          running += 1;
          most = Math.max(most, running);
          await new Promise<void>((resolve) => release.push(resolve));
          running -= 1;
          return 'done';
        },
      }),
    });
    const first = made.voice.transcribe(sound(4));
    const second = made.voice.transcribe(sound(4));
    expect(await made.voice.transcribe(sound(4))).toEqual({ kind: 'busy' });
    await vi.waitFor(() => expect(release).toHaveLength(1));
    release[0]?.();
    await vi.waitFor(() => expect(release).toHaveLength(2));
    release[1]?.();
    expect(await first).toEqual({ kind: 'ok', text: 'done' });
    expect(await second).toEqual({ kind: 'ok', text: 'done' });
    expect(most).toBe(1);
  });

  it('reports a failure and tries the model again next time', async () => {
    let attempts = 0;
    const made = await installed({
      load: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('no memory');
        }
        return echo;
      },
    });
    expect(await made.voice.transcribe(sound(4))).toEqual({ kind: 'failed' });
    expect(made.logs).toContain('voice: a recording could not be written');
    expect(await made.voice.transcribe(sound(4))).toEqual({ kind: 'ok', text: '4 samples' });
  });

  it('drops the model once it has been idle, and loads it again when needed', async () => {
    const load = vi.fn(async () => echo);
    const made = await installed({ load, idleMs: 1000 });
    vi.useFakeTimers();
    await made.voice.transcribe(sound(4));
    await vi.advanceTimersByTimeAsync(600);
    await made.voice.transcribe(sound(4));
    await vi.advanceTimersByTimeAsync(600);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    await made.voice.transcribe(sound(4));
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('the speech runtime', () => {
  it('gives a loader, or none on a host it has no build for', () => {
    const loader = parakeetLoader();
    expect(loader === null || typeof loader === 'function').toBe(true);
  });

  const modelDir = process.env['FAUVE_VOICE_MODEL'];
  it.skipIf(modelDir === undefined)('writes a second of silence with the real model', async () => {
    const loader = parakeetLoader();
    if (loader === null || modelDir === undefined) {
      throw new Error('the speech runtime is not installed');
    }
    const recognizer = await loader(modelDir);
    expect(typeof (await recognizer.transcribe(new Float32Array(16_000)))).toBe('string');
  });
});
