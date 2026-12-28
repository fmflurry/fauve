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
  pcm = new Uint8Array(4);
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

  record() {
    this.recordCalls += 1;
    if (this.recordError !== null) {
      return Promise.reject(this.recordError);
    }
    return Promise.resolve({
      stop: () => {
        this.stopped += 1;
        return Promise.resolve(this.pcm);
      },
      cancel: () => {
        this.cancelled += 1;
      },
    });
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
    await insecure.facade.begin(() => undefined);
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
    await old.facade.begin(() => undefined);
    expect(old.facade.notice()).toBe('This browser cannot record sound.');
  });

  it('says on a tap that the server cannot write words, without asking for the microphone', async () => {
    const { facade, useCase } = setup((fake) => (fake.current = state('unsupported')));
    await facade.refresh();
    await facade.begin(() => undefined);
    expect(facade.notice()).toBe('This server cannot write what you say.');
    expect(facade.installOffered()).toBe(false);
    expect(useCase.recordCalls).toBe(0);
  });

  it('asks for the microphone inside the tap, before the status read answers', async () => {
    const { facade, useCase } = setup();
    let answer: (status: VoiceStatus) => void = () => undefined;
    useCase.held = new Promise((resolve) => (answer = resolve));
    const starting = facade.begin(() => undefined);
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
    await facade.begin(() => undefined);
    await vi.waitFor(() => expect(useCase.cancelled).toBe(1));
    expect(facade.phase()).toBe('idle');
    expect(facade.notice()).toBe('The speech model is not installed on this server yet.');
    expect(facade.installOffered()).toBe(true);
  });

  it('says the server could not be reached when its status cannot be read', async () => {
    const { facade, useCase } = setup();
    useCase.held = Promise.reject(new GatewayRequestError('unavailable', ''));
    await facade.begin(() => undefined);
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

  it('records, sends the sound, and hands over the words', async () => {
    const { facade, useCase, guard } = setup();
    await facade.refresh();
    const texts: string[] = [];
    await facade.begin((text) => texts.push(text));
    expect(facade.phase()).toBe('recording');
    TestBed.tick();
    expect(guard.busy()).toBe(true);
    await facade.finish((text) => texts.push(text));
    expect(texts).toEqual(['Hello there.']);
    expect(useCase.heard).toEqual([useCase.pcm]);
    expect(facade.phase()).toBe('idle');
    TestBed.tick();
    expect(guard.busy()).toBe(false);
  });

  it('counts the seconds and ends the recording at two minutes', async () => {
    vi.useFakeTimers();
    const { facade } = setup();
    await facade.refresh();
    const texts: string[] = [];
    await facade.begin((text) => texts.push(text));
    await vi.advanceTimersByTimeAsync(3000);
    expect(facade.seconds()).toBe(3);
    await vi.advanceTimersByTimeAsync((voiceMaxSeconds - 3) * 1000);
    expect(texts).toEqual(['Hello there.']);
    expect(facade.phase()).toBe('idle');
  });

  it('does not record while the model is missing, and offers the way to its install', async () => {
    const { facade, useCase } = setup((fake) => (fake.current = state('missing')));
    await facade.refresh();
    const record = vi.spyOn(useCase, 'record');
    await facade.begin(() => undefined);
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
    await facade.begin(() => undefined);
    expect(facade.installOffered()).toBe(true);
    useCase.current = state('ready');
    useCase.recordError = new VoiceRecorderError('denied');
    await facade.begin(() => undefined);
    expect(facade.notice()).toContain('microphone was refused');
    expect(facade.installOffered()).toBe(false);
  });

  it('reads the status again before refusing: another device may have installed the model', async () => {
    const { facade, useCase } = setup((fake) => (fake.current = state('missing')));
    await facade.refresh();
    useCase.current = state('ready');
    await facade.begin(() => undefined);
    expect(facade.phase()).toBe('recording');
    facade.cancel();
  });

  it('drops the notice and its install link when the owner turns to another server', async () => {
    const { facade, connection } = setup((fake) => (fake.current = state('missing')));
    await facade.refresh();
    await facade.begin(() => undefined);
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
    await facade.begin(() => undefined);
    expect(facade.notice()).toContain('microphone was refused');
    expect(facade.installOffered()).toBe(false);
    useCase.recordError = new VoiceRecorderError('unavailable');
    await facade.begin(() => undefined);
    expect(facade.notice()).toBe('The microphone could not be used.');
    expect(facade.phase()).toBe('idle');
  });

  it('drops a cancelled recording without sending it', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    const texts: string[] = [];
    await facade.begin((text) => texts.push(text));
    facade.cancel();
    expect(useCase.cancelled).toBe(1);
    expect(facade.phase()).toBe('idle');
    await facade.finish((text) => texts.push(text));
    expect(useCase.heard).toEqual([]);
    expect(texts).toEqual([]);
  });

  it.each(['cancel', 'switch', 'edit'])('does not upload on %s while decoding', async (action) => {
    const { facade, useCase, connection } = setup();
    useCase.current = { ...state('ready'), provider: 'voxtral' };
    await facade.refresh();
    await facade.begin(() => undefined);
    const done = facade.finish(() => undefined);
    if (action === 'cancel') facade.cancel();
    if (action === 'switch') connection.activeId.set('server-b');
    if (action === 'edit') connection.url.set('https://another.example');
    await done;
    expect(useCase.heard).toEqual([]);
  });

  it('drops the words of a recording cancelled while they were being written', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    let answer: (text: string) => void = () => undefined;
    useCase.transcribe = () => new Promise((resolve) => (answer = resolve));
    const texts: string[] = [];
    await facade.begin((text) => texts.push(text));
    const done = facade.finish((text) => texts.push(text));
    await vi.waitFor(() => expect(facade.phase()).toBe('transcribing'));
    facade.cancel();
    answer('Too late.');
    await done;
    expect(texts).toEqual([]);
    expect(facade.phase()).toBe('idle');
  });

  it('frees the microphone of a recording cancelled before it started', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    const starting = facade.begin(() => undefined);
    facade.cancel();
    await starting;
    expect(useCase.cancelled).toBe(1);
    expect(facade.phase()).toBe('idle');
  });

  it('says when nothing was heard, and when the server could not write it', async () => {
    const { facade, useCase } = setup();
    await facade.refresh();
    useCase.words = '';
    await facade.begin(() => undefined);
    await facade.finish(() => undefined);
    expect(facade.notice()).toBe('No words were heard.');
    useCase.words = new GatewayRequestError(
      'voice_busy',
      'The server is still writing another recording',
    );
    await facade.begin(() => undefined);
    await facade.finish(() => undefined);
    expect(facade.notice()).toBe('The server is still writing another recording');
    expect(facade.installOffered()).toBe(false);
    useCase.words = new GatewayRequestError('voice_not_ready', 'The speech model is not installed');
    await facade.begin(() => undefined);
    await facade.finish(() => undefined);
    expect(facade.notice()).toBe('The speech model is not installed');
    expect(facade.installOffered()).toBe(true);
    useCase.words = new Error('boom');
    await facade.begin(() => undefined);
    await facade.finish(() => undefined);
    expect(facade.notice()).toBe('The recording could not be written.');
  });

  it('sends no empty recording to the server', async () => {
    const { facade, useCase } = setup((fake) => (fake.pcm = new Uint8Array(0)));
    await facade.refresh();
    await facade.begin(() => undefined);
    await facade.finish(() => undefined);
    expect(useCase.heard).toEqual([]);
    expect(facade.notice()).toBe('No words were heard.');
  });

  it('starts over on another server', async () => {
    const { facade, useCase, connection } = setup();
    await facade.refresh();
    await facade.begin(() => undefined);
    useCase.current = state('missing');
    connection.activeId.set('server-b');
    TestBed.tick();
    expect(useCase.cancelled).toBe(1);
    expect(facade.phase()).toBe('idle');
    await vi.waitFor(() => expect(facade.status()?.state).toBe('missing'));
  });
});
