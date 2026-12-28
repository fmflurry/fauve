import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceRecorderError } from '@/modules/bots/core/ports/voice-recorder.port';
import {
  BrowserVoiceRecorderAdapter,
  recordingFormat,
} from '@/modules/bots/infrastructure/adapters/browser-voice-recorder.adapter';

class FakeRecorder extends EventTarget {
  static last: FakeRecorder | null = null;
  static refuse = false;
  static writes: readonly string[] = ['audio/webm;codecs=opus', 'audio/webm'];
  state: 'inactive' | 'recording' = 'inactive';
  readonly mimeType: string;
  slice: number | undefined;

  static isTypeSupported(type: string): boolean {
    return FakeRecorder.writes.includes(type);
  }

  constructor(_stream: unknown, options?: { mimeType?: string }) {
    super();
    if (FakeRecorder.refuse) {
      throw new Error('no recorder');
    }
    this.mimeType = options?.mimeType ?? '';
    FakeRecorder.last = this;
  }

  start(slice?: number): void {
    this.slice = slice;
    this.state = 'recording';
  }

  stop(): void {
    this.state = 'inactive';
    const data = Object.assign(new Event('dataavailable'), { data: new Blob(['sound']) });
    this.dispatchEvent(data);
    this.dispatchEvent(new Event('stop'));
  }
}

const sound = {
  numberOfChannels: 1,
  sampleRate: 48_000,
  getChannelData: () => new Float32Array([0.5, 0.5, 0.5, -1, -1, -1]),
};

class FakeAudioContext {
  static closed = 0;
  static made = 0;
  static resumed = 0;
  static callbacksOnly = false;
  state = 'suspended';

  constructor() {
    FakeAudioContext.made += 1;
  }

  resume(): Promise<void> {
    FakeAudioContext.resumed += 1;
    this.state = 'running';
    return Promise.resolve();
  }

  decodeAudioData(
    _bytes: ArrayBuffer,
    done?: (value: unknown) => void,
  ): Promise<unknown> | undefined {
    if (FakeAudioContext.callbacksOnly) {
      done?.(sound);
      return undefined;
    }
    return Promise.resolve(sound);
  }

  close(): Promise<void> {
    FakeAudioContext.closed += 1;
    return Promise.resolve();
  }
}

function browser(getUserMedia: () => Promise<unknown>) {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] };
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: vi.fn(() => getUserMedia().then((value) => value ?? stream)) },
  });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('AudioContext', FakeAudioContext);
  return { track };
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeRecorder.last = null;
  FakeRecorder.refuse = false;
  FakeRecorder.writes = ['audio/webm;codecs=opus', 'audio/webm'];
  FakeAudioContext.closed = 0;
  FakeAudioContext.made = 0;
  FakeAudioContext.resumed = 0;
  FakeAudioContext.callbacksOnly = false;
});

describe('BrowserVoiceRecorderAdapter', () => {
  it('cannot record where the page has no microphone, and says why', async () => {
    vi.stubGlobal('navigator', {});
    const adapter = new BrowserVoiceRecorderAdapter();
    expect(adapter.supported()).toBe(false);
    expect(adapter.blocker()).toBe('unsupported');
    await expect(adapter.start()).rejects.toMatchObject({ reason: 'unavailable' });
    browser(() => Promise.resolve(undefined));
    vi.stubGlobal('isSecureContext', false);
    expect(adapter.blocker()).toBe('insecure');
  });

  it('asks for the microphone and starts the sound inside the tap', () => {
    browser(() => new Promise(() => undefined));
    void new BrowserVoiceRecorderAdapter().start();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    expect([FakeAudioContext.made, FakeAudioContext.resumed]).toEqual([1, 1]);
  });

  it('records MP4 where the browser writes no WebM, as Safari does, and slices it', async () => {
    browser(() => Promise.resolve(undefined));
    FakeRecorder.writes = ['audio/mp4'];
    expect(recordingFormat()).toBe('audio/mp4');
    FakeAudioContext.callbacksOnly = true;
    const recording = await new BrowserVoiceRecorderAdapter().start();
    expect([FakeRecorder.last?.mimeType, FakeRecorder.last?.slice]).toEqual(['audio/mp4', 1000]);
    const pcm = await recording.stop();
    expect(pcm.length).toBeGreaterThan(0);
    expect(FakeAudioContext.made).toBe(1);
  });

  it('records, then gives the sound as 16 kHz samples and frees the microphone', async () => {
    const { track } = browser(() => Promise.resolve(undefined));
    const adapter = new BrowserVoiceRecorderAdapter();
    expect(adapter.supported()).toBe(true);
    const recording = await adapter.start();
    expect(FakeRecorder.last?.state).toBe('recording');
    const pcm = await recording.stop();
    const view = new DataView(pcm.buffer);
    expect([view.getInt16(0, true), view.getInt16(2, true)]).toEqual([16384, -32768]);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(FakeAudioContext.closed).toBe(1);
  });

  it('frees the microphone of a cancelled recording', async () => {
    const { track } = browser(() => Promise.resolve(undefined));
    const recording = await new BrowserVoiceRecorderAdapter().start();
    recording.cancel();
    expect(FakeRecorder.last?.state).toBe('inactive');
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('tells a refused microphone from one that is not there', async () => {
    browser(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    await expect(new BrowserVoiceRecorderAdapter().start()).rejects.toMatchObject({
      reason: 'denied',
    });
    browser(() => Promise.reject(new DOMException('no', 'NotFoundError')));
    const failed = new BrowserVoiceRecorderAdapter().start();
    await expect(failed).rejects.toBeInstanceOf(VoiceRecorderError);
    await expect(failed).rejects.toMatchObject({ reason: 'unavailable' });
  });

  it('frees the microphone when the recorder cannot start', async () => {
    const { track } = browser(() => Promise.resolve(undefined));
    FakeRecorder.refuse = true;
    await expect(new BrowserVoiceRecorderAdapter().start()).rejects.toMatchObject({
      reason: 'unavailable',
    });
    expect(track.stop).toHaveBeenCalledTimes(1);
  });
});
