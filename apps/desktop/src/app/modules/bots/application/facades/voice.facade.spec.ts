import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { voiceMaxSeconds, type VoiceStatus } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ReloadGuard } from '@/core/reload-guard';
import { VoiceFacade } from '@/modules/bots/application/facades/voice.facade';
import { VoiceUseCase } from '@/modules/bots/application/use-cases/voice.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import {
  VoiceRecorderError,
  type VoiceBlocker,
} from '@/modules/bots/core/ports/voice-recorder.port';

const state = (name: VoiceStatus['state'], progress: number | null = null): VoiceStatus => ({
  state: name,
  progress,
  message: name === 'failed' ? 'The downloaded model is incomplete' : null,
});

class FakeUseCase {
  current: VoiceStatus = state('ready');
  statusReads = 0;
  installs = 0;
  supported = true;
  blocker: VoiceBlocker | null = null;
  held: Promise<VoiceStatus> | null = null;
  recordCalls = 0;
  recordError: Error | null = null;
  hear: (frame: Float32Array) => void = () => undefined;
  lose: () => void = () => undefined;
  words: string | Error = 'Hello there.';
  stopped = 0;
  cancelled = 0;
  heard: Uint8Array[] = [];

  status(): Promise<VoiceStatus> {
    this.statusReads += 1;
    return this.held ?? Promise.resolve(this.current);
  }

  install(): Promise<VoiceStatus> {
    this.installs += 1;
    this.current = state('installing', 0);
    return Promise.resolve(this.current);
  }

  canRecord(): boolean {
    return this.supported;
  }

  recordBlocker(): VoiceBlocker | null {
    return this.blocker;
  }

  record(heard: (frame: Float32Array) => void, lost: () => void, signal: AbortSignal) {
    signal.addEventListener('abort', () => (this.cancelled += 1));
    this.recordCalls += 1;
    this.hear = heard;
    this.lose = lost;
    if (this.recordError !== null) {
      return Promise.reject(this.recordError);
    }
    return Promise.resolve({
      sampleRate: 16_000,
      stop: () => {
        this.stopped += 1;
        return Promise.resolve();
      },
    });
  }

  /** Speaks for some frames of 20 ms, then keeps quiet for some. */
  say(talk: number, rest = 0): void {
    for (let index = 0; index < talk + rest; index += 1) {
      this.hear(new Float32Array(320).fill(index < talk ? 0.2 : 0));
    }
  }

  transcribe(pcm: Uint8Array): Promise<string> {
    this.heard.push(pcm);
    return this.words instanceof Error ? Promise.reject(this.words) : Promise.resolve(this.words);
  }
}

function setup(change: (useCase: FakeUseCase) => void = () => undefined) {
  const useCase = new FakeUseCase();
  change(useCase);
  const connection = {
    url: signal('http://localhost:4937'),
    activeId: signal('server-a'),
    prepare: () => Promise.resolve(),
  };
  TestBed.configureTestingModule({
    providers: [
      VoiceFacade,
      { provide: VoiceUseCase, useValue: useCase },
      { provide: GatewayConnection, useValue: connection },
    ],
  });
  const facade = TestBed.inject(VoiceFacade);
  return { facade, useCase, connection, guard: TestBed.inject(ReloadGuard) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Answers each request by hand. */
function answers(useCase: FakeUseCase) {
  const waiting: { bytes: number; give: (words: string | Error) => void }[] = [];
  useCase.transcribe = (pcm) => {
    useCase.heard.push(pcm);
    return new Promise((resolve, reject) =>
      waiting.push({
        bytes: pcm.length,
        give: (words) => (words instanceof Error ? reject(words) : resolve(words)),
      }),
    );
  };
  return waiting;
}

const bytes = (useCase: FakeUseCase): number =>
  useCase.heard.reduce((sum, pcm) => sum + pcm.length, 0);

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

function touchScreen(coarse: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: coarse && query === '(pointer: coarse)',
  }));
}

describe('VoiceFacade', () => {
  it('shows the microphone wherever this device can record, before and whatever the server says', async () => {
    touchScreen(false);
    const { facade, useCase } = setup((fake) => (fake.current = state('unsupported')));
    expect(facade.offered()).toBe(true);
    facade.load();
    facade.load();
    await vi.waitFor(() => expect(facade.status()).toEqual(state('unsupported')));
    expect(facade.offered()).toBe(true);
    expect(useCase.statusReads).toBe(1);
  });

  it('hides the microphone on a computer that cannot record', () => {
    touchScreen(false);
    const { facade } = setup((fake) => {
      fake.supported = false;
      fake.blocker = 'unsupported';
    });
    expect(facade.offered()).toBe(false);
  });

  it('shows the microphone on a touch screen that cannot record, and says why on a tap', async () => {
    touchScreen(true);
    const insecure = setup((fake) => {
      fake.supported = false;
      fake.blocker = 'insecure';
    });
    expect(insecure.facade.offered()).toBe(true);
    await insecure.facade.begin('d');
    expect(insecure.facade.notice()).toBe(
      'The microphone needs a secure page: open Fauve at its https:// address.',
    );
    expect([insecure.useCase.recordCalls, insecure.useCase.statusReads]).toEqual([0, 0]);
    expect(insecure.facade.phase()).toBe('idle');
    TestBed.resetTestingModule();
    const old = setup((fake) => {
      fake.supported = false;
      fake.blocker = 'unsupported';
    });
    await old.facade.begin('d');
    expect(old.facade.notice()).toBe('This browser cannot record sound.');
  });

  it('says on a tap that the server cannot write words, without asking for the microphone', async () => {
    const { facade, useCase } = setup((fake) => (fake.current = state('unsupported')));
    await facade.refresh();
    await facade.begin('d');
    expect(facade.notice()).toBe('This server cannot write what you say.');
    expect(facade.installOffered()).toBe(false);
    expect(useCase.recordCalls).toBe(0);
  });

  it('asks for the microphone inside the tap, before the status read answers', async () => {
    const { facade, useCase } = setup();
    let answer: (status: VoiceStatus) => void = () => undefined;
    useCase.held = new Promise((resolve) => (answer = resolve));
    const starting = facade.begin('d');
    expect(useCase.recordCalls).toBe(1);
    expect(facade.phase()).toBe('starting');
    answer(state('ready'));
    await starting;
    expect(facade.phase()).toBe('recording');
    facade.cancel();
  });

  it('lets the microphone go when the status read in the same tap says the model is missing', async () => {
    const { facade, useCase } = setup();
    useCase.held = Promise.resolve(state('missing'));
    await facade.begin('d');
    await vi.waitFor(() => expect(useCase.cancelled).toBe(1));
    expect(facade.phase()).toBe('idle');
    expect(facade.notice()).toBe('The speech model is not installed on this server yet.');
    expect(facade.installOffered()).toBe(true);
  });

  it('says the server could not be reached when its status cannot be read', async () => {
    const { facade, useCase } = setup();
    useCase.held = Promise.reject(new GatewayRequestError('unavailable', ''));
    await facade.begin('d');
    await vi.waitFor(() => expect(useCase.cancelled).toBe(1));
    expect(facade.notice()).toBe('The server could not be reached.');
    facade.cancel();
  });

  it('follows an install until it ends', async () => {
    vi.useFakeTimers();
    const { facade, useCase } = setup((fake) => (fake.current = state('missing')));
    await facade.refresh();
    await facade.install();
    expect(facade.status()?.state).toBe('installing');
    useCase.current = state('installing', 0.5);
    await vi.advanceTimersByTimeAsync(2000);
    expect(facade.status()?.progress).toBe(0.5);
    useCase.current = state('ready');
    await vi.advanceTimersByTimeAsync(2000);
    expect(facade.status()?.state).toBe('ready');
    const reads = useCase.statusReads;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(useCase.statusReads).toBe(reads);
  });

  it('asks again when the server was out of reach at launch', async () => {
    vi.useFakeTimers();
    const { facade, useCase } = setup();
    const read = useCase.status.bind(useCase);
    useCase.status = () => Promise.reject(new GatewayRequestError('unavailable', 'Unreachable'));
    await facade.refresh();
    expect(facade.status()).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(facade.status()).toBeNull();
    useCase.status = read;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(facade.status()).toEqual(state('ready'));
    expect(facade.statusError()).toBeNull();
  });

  it('follows an install past a read that failed', async () => {
    vi.useFakeTimers();
    const { facade, useCase } = setup((fake) => (fake.current = state('missing')));
    await facade.refresh();
    await facade.install();
    const read = useCase.status.bind(useCase);
    useCase.status = () => Promise.reject(new GatewayRequestError('unavailable', 'Unreachable'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(facade.statusError()).toBe('Unreachable');
    useCase.current = state('ready');
    useCase.status = read;
    await vi.advanceTimersByTimeAsync(5000);
    expect(facade.status()?.state).toBe('ready');
  });

  it('does not ask again once the status is known and settled', async () => {
    vi.useFakeTimers();
    const { facade, useCase } = setup();
    await facade.refresh();
    let reads = 0;
    useCase.status = () => {
      reads += 1;
      return Promise.reject(new GatewayRequestError('unavailable', 'Unreachable'));
    };
    await facade.refresh();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reads).toBe(1);
  });

  it('says why the status or the install could not be read', async () => {
    const { facade, useCase } = setup();
    useCase.status = () =>
      Promise.reject(new GatewayRequestError('unavailable', 'Gateway unavailable'));
    await facade.refresh();
    expect(facade.statusError()).toBe('Gateway unavailable');
    useCase.install = () => Promise.reject(new Error('boom'));
    await facade.install();
    expect(facade.statusError()).toBe('Could not install the speech model');
  });

  it('writes a phrase while the owner still speaks, and the last words on the stop', async () => {
    const { facade, useCase, guard } = setup();
    await facade.refresh();
    await facade.begin('d');
    expect([facade.phase(), facade.draft()]).toEqual(['recording', 'd']);
    TestBed.tick();
    expect(guard.busy()).toBe(true);
    useCase.say(60, 40);
    await settle();
    expect(facade.phase()).toBe('recording');
    expect(facade.takeWords('another')).toBe('');
    expect(facade.takeWords('d')).toBe('Hello there.');
    expect(facade.takeWords('d')).toBe('');
    useCase.words = 'Good night.';
    useCase.say(30);
    await expect(facade.finish()).resolves.toBe(true);
    expect([facade.phase(), facade.draft()]).toEqual(['idle', null]);
    TestBed.tick();
    expect(guard.busy()).toBe(true);
    expect(facade.takeWords('d')).toBe('Good night.');
    TestBed.tick();
    expect(guard.busy()).toBe(false);
    expect(bytes(useCase)).toBe(130 * 640);
  });

  it('counts the seconds and ends the recording at two minutes', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    await facade.begin('d');
    useCase.say(170);
    expect(facade.seconds()).toBe(3);
    useCase.say(voiceMaxSeconds * 50);
    await settle();
    expect(facade.phase()).toBe('idle');
    expect(useCase.stopped).toBe(1);
    expect(bytes(useCase)).toBe(voiceMaxSeconds * 32_000);
  });

  it('asks a slow server for one thing at a time, and keeps the words in order', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    const waiting = answers(useCase);
    await facade.begin('d');
    useCase.say(60, 40);
    useCase.say(60, 40);
    useCase.say(60, 40);
    await settle();
    expect(waiting).toHaveLength(1);
    const done = facade.finish();
    await settle();
    expect(waiting).toHaveLength(1);
    waiting[0]?.give('One.');
    await settle();
    expect(waiting).toHaveLength(2);
    waiting[1]?.give('Two, three.');
    await done;
    expect(waiting).toHaveLength(2);
    expect(facade.takeWords('d')).toBe('One. Two, three.');
    expect(bytes(useCase)).toBeGreaterThanOrEqual((100 + 100 + 60) * 640);
  });

  it('writes a part the server failed on with the next one', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    const waiting = answers(useCase);
    await facade.begin('d');
    useCase.say(60, 40);
    waiting[0]?.give(new GatewayRequestError('voice_busy', 'Busy'));
    await settle();
    expect(facade.notice()).toBe('Busy');
    useCase.say(60);
    expect(waiting).toHaveLength(1);
    useCase.say(0, 40);
    expect(waiting).toHaveLength(2);
    expect(waiting[1]?.bytes).toBeGreaterThan(160 * 640);
    waiting[1]?.give('One. Two.');
    await settle();
    expect(facade.notice()).toBeNull();
    expect(facade.takeWords('d')).toBe('One. Two.');
    facade.cancel();
  });

  it('bills Voxtral whole seconds, and sends a failed part again only on the stop', async () => {
    const { facade, useCase } = setup();
    useCase.current = { ...state('ready'), provider: 'voxtral' };
    await facade.refresh();
    const waiting = answers(useCase);
    await facade.begin('d');
    useCase.say(65, 100);
    expect(waiting).toHaveLength(1);
    expect((waiting[0]?.bytes ?? 1) % 32_000).toBe(0);
    waiting[0]?.give(new GatewayRequestError('voice_unavailable', 'Failed'));
    await settle();
    useCase.say(65, 100);
    useCase.say(65, 100);
    await settle();
    expect(waiting).toHaveLength(1);
    const done = facade.finish();
    await settle();
    expect(waiting).toHaveLength(2);
    expect((waiting[1]?.bytes ?? 1) % 32_000).toBe(0);
    expect(waiting[1]?.bytes).toBeGreaterThanOrEqual((165 + 165 + 65) * 640);
    waiting[1]?.give('All of it.');
    await done;
    expect(facade.takeWords('d')).toBe('All of it.');
  });

  it('keeps the last words when the server fails, for another try', async () => {
    const { facade, useCase, guard } = setup();
    await facade.refresh();
    await facade.begin('d');
    useCase.say(60);
    useCase.words = new GatewayRequestError('unavailable', 'Unreachable');
    await expect(facade.finish()).resolves.toBe(false);
    expect([facade.phase(), facade.unsent(), facade.notice()]).toEqual([
      'idle',
      true,
      'Unreachable',
    ]);
    TestBed.tick();
    expect(guard.busy()).toBe(true);
    await facade.begin('another');
    expect(useCase.recordCalls).toBe(1);
    useCase.words = 'Hello there.';
    await expect(facade.finish()).resolves.toBe(true);
    expect([facade.phase(), facade.unsent(), facade.notice()]).toEqual(['idle', false, null]);
    expect(facade.takeWords('d')).toBe('Hello there.');
    expect(useCase.heard.map((pcm) => pcm.length)).toEqual([60 * 640, 60 * 640]);
  });

  it.each([
    ['voxtral', undefined, 'parakeet'],
    ['parakeet', 'voxtral', 'parakeet'],
  ] as const)(
    'tries sound recorded for %s again with the provider chosen since, but never moves it to Mistral',
    async (recorded, chosen, asked) => {
      const { facade, useCase } = setup();
      useCase.current = { ...state('ready'), provider: recorded };
      await facade.refresh();
      const transcribe = vi.spyOn(useCase, 'transcribe');
      await facade.begin('d');
      useCase.say(60);
      useCase.words = new GatewayRequestError('voice_credentials', 'Bad key');
      await facade.finish();
      useCase.current = { ...state('ready'), provider: chosen };
      await facade.refresh();
      useCase.words = 'Hello there.';
      await facade.finish();
      expect(transcribe).toHaveBeenLastCalledWith(expect.anything(), asked);
    },
  );

  it('writes what was said when the microphone goes away', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    await facade.begin('d');
    useCase.say(60);
    useCase.lose();
    await settle();
    expect(facade.takeWords('d')).toBe('Hello there.');
    expect(facade.phase()).toBe('idle');
  });

  it('does not record while the model is missing, and offers the way to its install', async () => {
    const { facade, useCase } = setup((fake) => (fake.current = state('missing')));
    await facade.refresh();
    const record = vi.spyOn(useCase, 'record');
    await facade.begin('d');
    expect(record).not.toHaveBeenCalled();
    expect(facade.phase()).toBe('idle');
    expect(facade.notice()).toBe('The speech model is not installed on this server yet.');
    expect(facade.installOffered()).toBe(true);
    facade.dismissNotice();
    expect(facade.notice()).toBeNull();
    expect(facade.installOffered()).toBe(false);
  });

  it('offers the install after a failed one, and stops offering once the model is there', async () => {
    const { facade, useCase } = setup((fake) => (fake.current = state('failed')));
    await facade.refresh();
    await facade.begin('d');
    expect(facade.installOffered()).toBe(true);
    useCase.current = state('ready');
    useCase.recordError = new VoiceRecorderError('denied');
    await facade.begin('d');
    expect(facade.notice()).toContain('microphone was refused');
    expect(facade.installOffered()).toBe(false);
  });

  it('reads the status again before refusing: another device may have installed the model', async () => {
    const { facade, useCase } = setup((fake) => (fake.current = state('missing')));
    await facade.refresh();
    useCase.current = state('ready');
    await facade.begin('d');
    expect(facade.phase()).toBe('recording');
    facade.cancel();
  });

  it('drops the notice and its install link when the owner turns to another server', async () => {
    const { facade, connection } = setup((fake) => (fake.current = state('missing')));
    await facade.refresh();
    await facade.begin('d');
    expect(facade.installOffered()).toBe(true);
    connection.activeId.set('server-b');
    TestBed.tick();
    expect(facade.notice()).toBeNull();
    expect(facade.installOffered()).toBe(false);
  });

  it('says so when the microphone is refused', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    useCase.recordError = new VoiceRecorderError('denied');
    await facade.begin('d');
    expect(facade.notice()).toContain('microphone was refused');
    expect(facade.installOffered()).toBe(false);
    useCase.recordError = new VoiceRecorderError('unavailable');
    await facade.begin('d');
    expect(facade.notice()).toBe('The microphone could not be used.');
    expect(facade.phase()).toBe('idle');
  });

  it('drops a cancelled recording without sending it', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    await facade.begin('d');
    useCase.say(60);
    facade.cancel();
    expect(useCase.cancelled).toBe(1);
    expect(facade.phase()).toBe('idle');
    await facade.finish();
    expect(useCase.heard).toEqual([]);
    expect(facade.takeWords('d')).toBe('');
  });

  it.each(['cancel', 'switch', 'edit'])('does not upload on %s while stopping', async (action) => {
    const { facade, useCase, connection } = setup();
    useCase.current = { ...state('ready'), provider: 'voxtral' };
    await facade.refresh();
    await facade.begin('d');
    useCase.say(60);
    const done = facade.finish();
    if (action === 'cancel') facade.cancel();
    if (action === 'switch') connection.activeId.set('server-b');
    if (action === 'edit') connection.url.set('https://another.example');
    await expect(done).resolves.toBe(false);
    expect(useCase.heard).toEqual([]);
  });

  it('drops the words of a recording cancelled while they were being written', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    const waiting = answers(useCase);
    await facade.begin('d');
    useCase.say(60);
    const done = facade.finish();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    facade.cancel();
    waiting[0]?.give('Too late.');
    await expect(done).resolves.toBe(false);
    expect(facade.takeWords('d')).toBe('');
    expect(facade.phase()).toBe('idle');
  });

  it('frees the microphone at once when cancelled while the server is slow to answer', () => {
    const { facade, useCase } = setup();
    useCase.held = new Promise(() => undefined);
    void facade.begin('d');
    expect(useCase.recordCalls).toBe(1);
    facade.cancel();
    expect(useCase.cancelled).toBe(1);
  });

  it('frees the microphone of a recording cancelled before it started', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    const starting = facade.begin('d');
    facade.cancel();
    await starting;
    expect(useCase.cancelled).toBe(1);
    expect(facade.phase()).toBe('idle');
  });

  it('says when nothing was heard, and when the server could not write it', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    const dictate = async (words: string | Error): Promise<void> => {
      facade.cancel();
      useCase.words = words;
      await facade.begin('d');
      useCase.say(60);
      await facade.finish();
    };
    await dictate('');
    expect(facade.notice()).toBe('No words were heard.');
    await dictate(
      new GatewayRequestError('voice_busy', 'The server is still writing another recording'),
    );
    expect(facade.notice()).toBe('The server is still writing another recording');
    expect(facade.installOffered()).toBe(false);
    await dictate(new GatewayRequestError('voice_not_ready', 'The speech model is not installed'));
    expect(facade.notice()).toBe('The speech model is not installed');
    expect(facade.installOffered()).toBe(true);
    await dictate(new Error('boom'));
    expect(facade.notice()).toBe('The recording could not be written.');
  });

  it('sends no empty recording to the server', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    await facade.begin('d');
    await facade.finish();
    expect(useCase.heard).toEqual([]);
    expect(facade.notice()).toBe('No words were heard.');
  });

  it('starts over on another server', async () => {
    const { facade, useCase, connection } = setup();
    await facade.refresh();
    await facade.begin('d');
    useCase.current = state('missing');
    connection.activeId.set('server-b');
    TestBed.tick();
    expect(useCase.cancelled).toBe(1);
    expect(facade.phase()).toBe('idle');
    await vi.waitFor(() => expect(facade.status()?.state).toBe('missing'));
  });
});
