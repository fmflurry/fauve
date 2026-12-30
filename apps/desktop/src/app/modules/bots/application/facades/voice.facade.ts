import { translate } from '@/core/i18n';
import type { VoxtralCatalog, SttUpdate, SttView, SttProvider } from '@fauve/shared';
import type { CompanionWorkStep } from '../../core/rules/companion-activity';
import type { CallMood } from '@/modules/bots/core/rules/companion';
import type { ChannelCall } from '../services/channel-call';
import { Subject } from 'rxjs';
import type {
  LiveCall,
  LiveOptions,
  Conversation,
  ConversationResult,
} from '@/modules/bots/core/ports/voice.port';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { voiceMaxSeconds, type CallSetup, type VoiceStatus } from '@fauve/shared';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ReloadGuard } from '@/core/reload-guard';
import { VoiceUseCase } from '@/modules/bots/application/use-cases/voice.use-case';
import { DictationAudio } from '@/modules/bots/core/rules/dictation';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import {
  VoiceRecorderError,
  type VoiceBlocker,
  type VoiceRecording,
} from '@/modules/bots/core/ports/voice-recorder.port';

export type CallGlance = {
  readonly botId: string;
  readonly mood: CallMood;
  readonly work?: CompanionWorkStep | null;
  readonly label: string;
  /** The last words said, by either side. */
  readonly caption: { readonly text: string; readonly owner: boolean } | null;
};

export type VoicePhase = 'idle' | 'starting' | 'recording' | 'transcribing';

type Dictation = {
  readonly draft: string;
  readonly server: readonly (string | null)[];
  readonly audio: DictationAudio;
  readonly microphone: AbortController;
  provider: SttProvider;
  recording: VoiceRecording | null;
  /** The part a failed request leaves waiting: it goes out again once there is more than this. */
  held: number;
  heard: boolean;
  writing: Promise<void> | null;
  ending: Promise<boolean> | null;
};

const pollMs = 2000;
const retryFirstMs = 5000;
const retryMaxMs = 60_000;
const notReady: Record<Exclude<VoiceStatus['state'], 'ready'>, string> = {
  get unsupported() {
    return translate('This server cannot write what you say.');
  },
  get missing() {
    return translate('The speech model is not installed on this server yet.');
  },
  get installing() {
    return translate('The speech model is still being installed on the server.');
  },
  get failed() {
    return translate('The speech model could not be installed on this server.');
  },
};
const blocked: Record<VoiceBlocker, string> = {
  get insecure() {
    return translate('The microphone needs a secure page: open Fauve at its https:// address.');
  },
  get unsupported() {
    return translate('This browser cannot record sound.');
  },
};
const deniedNotice = () =>
  translate(
    'The microphone was refused. Allow it for Fauve in the settings of this browser or device, then try again.',
  );

function touchScreen(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

@Injectable()
export class VoiceFacade {
  private readonly useCase = inject(VoiceUseCase);
  private readonly connection = inject(GatewayConnection);
  private readonly guard = inject(ReloadGuard);
  private readonly statusState = signal<VoiceStatus | null>(null);
  private readonly statusErrorState = signal<string | null>(null);
  readonly calling = signal(false);
  /** What the call with a golem does now, for whoever shows that golem. */
  readonly onCall = signal<CallGlance | null>(null);
  readonly callRequested = new Subject<ChannelCall | null>();
  private readonly phaseState = signal<VoicePhase>('idle');
  private readonly secondsState = signal(0);
  private readonly noticeState = signal<string | null>(null);
  private readonly installOfferedState = signal(false);
  readonly serverId = computed(() => [this.connection.activeId(), this.connection.url()]);
  private connectionId = this.serverId();
  private loaded = false;
  private statusTicket = 0;
  private dictation: Dictation | null = null;
  private readonly draftState = signal<string | null>(null);
  private readonly unsentState = signal(false);
  private readonly wordsState = signal<Readonly<Record<string, string>>>({});
  private poll: ReturnType<typeof setTimeout> | null = null;
  private retryMs = retryFirstMs;

  readonly canRecord = this.useCase.canRecord();
  readonly blocker = this.useCase.recordBlocker();
  readonly status = this.statusState.asReadonly();
  readonly statusError = this.statusErrorState.asReadonly();
  readonly phase = this.phaseState.asReadonly();
  /** The draft being dictated to. */
  readonly draft = this.draftState.asReadonly();
  /** The last words could not be written. Their sound waits for another finish(). */
  readonly unsent = this.unsentState.asReadonly();
  readonly seconds = this.secondsState.asReadonly();
  readonly notice = this.noticeState.asReadonly();
  readonly installOffered = this.installOfferedState.asReadonly();
  readonly offered = computed(() => this.canRecord || touchScreen());

  constructor() {
    effect(() => {
      const id = this.serverId();
      if (id === this.connectionId) {
        return;
      }
      this.connectionId = id;
      untracked(() => {
        this.cancel();
        this.dismissNotice();
        this.stopPoll();
        this.statusTicket += 1;
        this.statusState.set(null);
        this.statusErrorState.set(null);
        this.retryMs = retryFirstMs;
        if (this.loaded) {
          void this.refresh();
        }
      });
    });
    effect(() => {
      const waiting = this.unsentState() || Object.keys(this.wordsState()).length > 0;
      this.guard.hold('voice', this.calling() || this.phaseState() !== 'idle' || waiting);
    });
    inject(DestroyRef).onDestroy(() => {
      this.cancel();
      this.stopPoll();
      this.statusTicket += 1;
      this.guard.hold('voice', false);
    });
  }

  load(): void {
    if (this.loaded) {
      return;
    }
    this.loaded = true;
    const read = (): void => void this.refresh();
    void this.connection.prepare().then(read, read);
  }

  async refresh(): Promise<void> {
    this.loaded = true;
    const ticket = ++this.statusTicket;
    try {
      const status = await this.useCase.status();
      if (ticket === this.statusTicket) {
        this.take(status);
      }
    } catch (error) {
      if (ticket === this.statusTicket) {
        this.statusErrorState.set(message(error, translate('Could not read the speech model')));
        this.retry();
      }
    }
  }

  async install(): Promise<void> {
    const ticket = ++this.statusTicket;
    this.statusErrorState.set(null);
    try {
      const status = await this.useCase.install();
      if (ticket === this.statusTicket) {
        this.take(status);
      }
    } catch (error) {
      if (ticket === this.statusTicket) {
        this.statusErrorState.set(message(error, translate('Could not install the speech model')));
      }
    }
  }

  readonly audio = this.useCase.audio;
  readonly loudness = (): number | null => this.audio.loudness?.() ?? null;

  converse(request: Conversation): Promise<ConversationResult> {
    return this.useCase.converse(request);
  }

  kokoro(install = false): Promise<VoiceStatus> {
    return this.useCase.kokoro(install);
  }

  voxtralCatalog(): Promise<VoxtralCatalog> {
    return this.useCase.voxtralCatalog();
  }

  async stt(update?: SttUpdate): Promise<SttView> {
    const view = await this.useCase.stt(update);
    if (update) await this.refresh();
    return view;
  }
  live(options: LiveOptions): Promise<LiveCall> {
    return this.useCase.live(options);
  }
  warm(): Promise<CallSetup> {
    return this.useCase.warm();
  }

  transcribe(pcm: Uint8Array<ArrayBuffer>, provider?: SttProvider): Promise<string> {
    return this.useCase.transcribe(pcm, provider);
  }

  async begin(draft: string): Promise<void> {
    if (this.calling() || this.dictation !== null) {
      return;
    }
    this.dismissNotice();
    if (this.blocker !== null) {
      this.say(blocked[this.blocker]);
      return;
    }
    const dictation: Dictation = {
      draft,
      server: this.serverId(),
      audio: new DictationAudio(),
      microphone: new AbortController(),
      provider: 'parakeet',
      recording: null,
      held: 0,
      heard: false,
      writing: null,
      ending: null,
    };
    this.dictation = dictation;
    this.draftState.set(draft);
    this.phaseState.set('starting');
    const known = this.statusState()?.state;
    if (known !== undefined && known !== 'ready') {
      await this.refresh();
      if (dictation !== this.dictation || !this.ready()) {
        return;
      }
    }
    const asked = this.useCase.record(
      (frame) => this.hear(dictation, frame),
      () => {
        if (dictation === this.dictation) {
          void this.finish();
        }
      },
      dictation.microphone.signal,
    );
    // It may fail while the status is read, before anyone waits for it.
    asked.catch(() => undefined);
    if (this.statusState()?.state !== 'ready') {
      await this.refresh();
    }
    if (dictation !== this.dictation || !this.ready()) {
      dictation.microphone.abort();
      return;
    }
    dictation.provider = this.statusState()?.provider ?? 'parakeet';
    if (dictation.provider !== 'voxtral') {
      dictation.audio.step = 1;
    }
    try {
      dictation.recording = await asked;
    } catch (error) {
      if (dictation === this.dictation) {
        this.rest();
        this.say(
          error instanceof VoiceRecorderError && error.reason === 'denied'
            ? deniedNotice()
            : translate('The microphone could not be used.'),
        );
      }
      return;
    }
    if (dictation !== this.dictation) {
      return;
    }
    this.secondsState.set(0);
    this.phaseState.set('recording');
  }

  /**
   * Stops the microphone and writes what is left. False when that failed or was cancelled: after a
   * failure the sound is kept, and another call tries again.
   */
  finish(): Promise<boolean> {
    const dictation = this.dictation;
    if (dictation === null) {
      return Promise.resolve(true);
    }
    if (dictation.recording === null) {
      this.cancel();
      return Promise.resolve(true);
    }
    const status = this.statusState();
    // The owner may have chosen another provider since, but this was not recorded for Mistral.
    if (this.unsentState() && status !== null && status.provider !== 'voxtral') {
      dictation.provider = status.provider ?? 'parakeet';
    }
    return (dictation.ending ??= this.end(dictation, dictation.recording));
  }

  /** The words written for a draft and not in it yet. */
  takeWords(draft: string): string {
    const { [draft]: words = '', ...others } = this.wordsState();
    if (words.length > 0) {
      this.wordsState.set(others);
    }
    return words;
  }

  private hear(dictation: Dictation, frame: Float32Array): void {
    const { audio } = dictation;
    audio.push(frame);
    if (dictation !== this.dictation || this.phaseState() !== 'recording') {
      return;
    }
    this.secondsState.set(audio.seconds);
    if (audio.seconds >= voiceMaxSeconds) {
      void this.finish();
    } else if (dictation.writing === null && audio.ready > dictation.held) {
      dictation.writing = this.write(dictation)
        .catch((error: unknown) => {
          // Voxtral may have billed the request that failed: it hears this again only at the end.
          dictation.held = dictation.provider === 'voxtral' ? Infinity : audio.ready;
          this.fail(dictation, error);
        })
        .finally(() => (dictation.writing = null));
    }
  }

  private async end(dictation: Dictation, recording: VoiceRecording): Promise<boolean> {
    this.phaseState.set('transcribing');
    this.unsentState.set(false);
    this.dismissNotice();
    try {
      await recording.stop();
      dictation.audio.end();
      await dictation.writing;
      await this.write(dictation);
      if (!this.current(dictation)) {
        return false;
      }
      if (!dictation.heard) {
        this.say(translate('No words were heard.'));
      }
      this.rest();
      return true;
    } catch (error) {
      if (this.current(dictation)) {
        this.fail(dictation, error);
        dictation.ending = null;
        this.unsentState.set(true);
        this.phaseState.set('idle');
      }
      return false;
    }
  }

  // One request at a time keeps the words in order and the queue of the local model free. The sound
  // is let go only once its words are here.
  private async write(dictation: Dictation): Promise<void> {
    const { audio, draft, provider, recording } = dictation;
    while (recording !== null && audio.ready > 0 && this.current(dictation)) {
      const count = audio.ready;
      const pcm = audio.pcm(count, recording.sampleRate);
      const text = (await this.useCase.transcribe(pcm, provider)).trim();
      if (!this.current(dictation)) {
        return;
      }
      audio.drop(count);
      dictation.held = 0;
      this.dismissNotice();
      if (text.length > 0) {
        dictation.heard = true;
        this.wordsState.update((words) => ({
          ...words,
          [draft]: words[draft] === undefined ? text : `${words[draft]} ${text}`,
        }));
      }
    }
  }

  private current(dictation: Dictation): boolean {
    return dictation === this.dictation && dictation.server === this.serverId();
  }

  private fail(dictation: Dictation, error: unknown): void {
    if (!this.current(dictation)) {
      return;
    }
    const notReady = error instanceof GatewayRequestError && error.code === 'voice_not_ready';
    this.say(message(error, translate('The recording could not be written.')), notReady);
    if (notReady || (error instanceof GatewayRequestError && error.code === 'voice_changed')) {
      void this.refresh();
    }
  }

  private ready(): boolean {
    const state = this.statusState()?.state;
    if (state === 'ready') {
      return true;
    }
    this.rest();
    this.say(
      state === undefined ? translate('The server could not be reached.') : notReady[state],
      state === 'missing' || state === 'failed',
    );
    return false;
  }

  cancel(): void {
    this.dictation?.microphone.abort();
    this.rest();
  }

  private rest(): void {
    this.dictation = null;
    this.unsentState.set(false);
    this.draftState.set(null);
    this.phaseState.set('idle');
  }

  dismissNotice(): void {
    this.noticeState.set(null);
    this.installOfferedState.set(false);
  }

  private say(text: string, install = false): void {
    this.noticeState.set(text);
    this.installOfferedState.set(install);
  }

  private retry(): void {
    const state = this.statusState()?.state;
    if (state !== undefined && state !== 'installing') {
      return;
    }
    this.stopPoll();
    const wait = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, retryMaxMs);
    this.poll = setTimeout(() => {
      this.poll = null;
      void this.refresh();
    }, wait);
  }

  private take(status: VoiceStatus): void {
    this.statusState.set(status);
    this.statusErrorState.set(null);
    this.retryMs = retryFirstMs;
    this.stopPoll();
    if (status.state === 'installing') {
      this.poll = setTimeout(() => {
        this.poll = null;
        void this.refresh();
      }, pollMs);
    }
  }

  private stopPoll(): void {
    if (this.poll !== null) {
      clearTimeout(this.poll);
      this.poll = null;
    }
  }
}

function message(error: unknown, fallback: string): string {
  return error instanceof GatewayRequestError && error.message.length > 0
    ? error.message
    : fallback;
}
