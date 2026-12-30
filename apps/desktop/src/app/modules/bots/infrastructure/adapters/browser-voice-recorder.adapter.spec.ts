import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceRecorderError } from '@/modules/bots/core/ports/voice-recorder.port';
import { BrowserVoiceRecorderAdapter } from '@/modules/bots/infrastructure/adapters/browser-voice-recorder.adapter';

class FakeNode {
  static last: FakeNode | null = null;
  readonly frequency = { value: 0 };
  readonly port = {
    close: vi.fn(),
    onmessage: null as ((event: { data: Float32Array }) => void) | null,
  };
  readonly disconnect = vi.fn();

  constructor() {
    FakeNode.last = this;
  }

  connect(next: unknown): unknown {
    return next;
  }
}

class FakeAudioContext {
  static made: unknown[] = [];
  static resumed = 0;
  static closed = 0;
  readonly sampleRate = 48_000;
  readonly audioWorklet = { addModule: () => Promise.resolve() };

  constructor(options?: unknown) {
    FakeAudioContext.made.push(options);
  }

  resume(): Promise<void> {
    FakeAudioContext.resumed += 1;
    return Promise.resolve();
  }

  close(): Promise<void> {
    FakeAudioContext.closed += 1;
    return Promise.resolve();
  }

  createMediaStreamSource(): FakeNode {
    return new FakeNode();
  }

  createBiquadFilter(): FakeNode {
    return new FakeNode();
  }
}

const none = (): void => undefined;
const open = new AbortController().signal;

function browser(getUserMedia: () => Promise<unknown>) {
  const track = Object.assign(new EventTarget(), { stop: vi.fn(), readyState: 'live' });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: vi.fn(() => getUserMedia().then((value) => value ?? stream)) },
  });
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('AudioWorkletNode', FakeNode);
  return { track };
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeNode.last = null;
  FakeAudioContext.made = [];
  FakeAudioContext.resumed = 0;
  FakeAudioContext.closed = 0;
});

describe('BrowserVoiceRecorderAdapter', () => {
  it('cannot record where the page has no microphone, and says why', async () => {
    vi.stubGlobal('navigator', {});
    const adapter = new BrowserVoiceRecorderAdapter();
    expect(adapter.supported()).toBe(false);
    expect(adapter.blocker()).toBe('unsupported');
    await expect(adapter.start(none, none, open)).rejects.toMatchObject({ reason: 'unavailable' });
    browser(() => Promise.resolve(undefined));
    expect(adapter.supported()).toBe(true);
    vi.stubGlobal('isSecureContext', false);
    expect(adapter.blocker()).toBe('insecure');
  });

  it('asks for the microphone and starts the sound inside the tap, at the rate of the device', () => {
    browser(() => new Promise(() => undefined));
    void new BrowserVoiceRecorderAdapter().start(none, none, open);
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    expect([FakeAudioContext.made, FakeAudioContext.resumed]).toEqual([[undefined], 1]);
  });

  it('gives the sound as it comes, up to what was on its way at the stop', async () => {
    const { track } = browser(() => Promise.resolve(undefined));
    const frames: Float32Array[] = [];
    const recording = await new BrowserVoiceRecorderAdapter().start(
      (frame) => frames.push(frame),
      none,
      open,
    );
    expect(recording.sampleRate).toBe(48_000);
    const port = FakeNode.last!.port;
    port.onmessage?.({ data: new Float32Array([1]) });
    const stopped = recording.stop();
    expect(track.stop).not.toHaveBeenCalled();
    expect(port.close).not.toHaveBeenCalled();
    port.onmessage?.({ data: new Float32Array([2]) });
    await stopped;
    expect(frames.map((frame) => frame[0])).toEqual([1, 2]);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(FakeAudioContext.closed).toBe(1);
  });

  it('says when the microphone goes away, and frees it when cancelled', async () => {
    const { track } = browser(() => Promise.resolve(undefined));
    const lost = vi.fn();
    const cancel = new AbortController();
    await new BrowserVoiceRecorderAdapter().start(none, lost, cancel.signal);
    track.dispatchEvent(new Event('ended'));
    expect(lost).toHaveBeenCalledTimes(1);
    cancel.abort();
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('frees the microphone while the rest is still loading', async () => {
    const { track } = browser(() => Promise.resolve(undefined));
    vi.stubGlobal(
      'AudioContext',
      class extends FakeAudioContext {
        override readonly audioWorklet = { addModule: () => new Promise<void>(() => undefined) };
      },
    );
    const cancel = new AbortController();
    void new BrowserVoiceRecorderAdapter().start(none, none, cancel.signal);
    await new Promise((resolve) => setTimeout(resolve));
    expect(track.stop).not.toHaveBeenCalled();
    cancel.abort();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(FakeAudioContext.closed).toBe(1);
  });

  it('tells a refused microphone from one that is not there', async () => {
    browser(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    await expect(new BrowserVoiceRecorderAdapter().start(none, none, open)).rejects.toMatchObject({
      reason: 'denied',
    });
    expect(FakeAudioContext.closed).toBe(1);
    browser(() => Promise.reject(new DOMException('no', 'NotFoundError')));
    const failed = new BrowserVoiceRecorderAdapter().start(none, none, open);
    await expect(failed).rejects.toBeInstanceOf(VoiceRecorderError);
    await expect(failed).rejects.toMatchObject({ reason: 'unavailable' });
  });
});
