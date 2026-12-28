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
  private ticket = 0;
  private recordingProvider?: SttProvider;
  private recordingServer = this.serverId();
  private recording: VoiceRecording | null = null;
  private clock: ReturnType<typeof setInterval> | null = null;
  private poll: ReturnType<typeof setTimeout> | null = null;
  private retryMs = retryFirstMs;

  readonly canRecord = this.useCase.canRecord();
  readonly blocker = this.useCase.recordBlocker();
  readonly status = this.statusState.asReadonly();
  readonly statusError = this.statusErrorState.asReadonly();
  readonly phase = this.phaseState.asReadonly();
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
      this.guard.hold('voice', this.calling() || this.phaseState() !== 'idle');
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

  async begin(onText: (text: string) => void): Promise<void> {
    if (this.calling() || this.phaseState() !== 'idle') {
      return;
    }
    const ticket = ++this.ticket;
    const server = this.serverId();
    this.dismissNotice();
    if (this.blocker !== null) {
      this.say(blocked[this.blocker]);
      return;
    }
    this.phaseState.set('starting');
    const known = this.statusState()?.state;
    if (known !== undefined && known !== 'ready') {
      await this.refresh();
      if (ticket !== this.ticket) {
        return;
      }
      if (!this.ready()) {
        return;
      }
    }
    const asked = this.useCase.record();
    const drop = (): void => {
      asked.then(
        (recording) => recording.cancel(),
        () => undefined,
      );
    };
    if (this.statusState()?.state !== 'ready') {
      await this.refresh();
    }
    if (ticket !== this.ticket) {
      drop();
      return;
    }
    if (!this.ready()) {
      drop();
      return;
    }
    const provider = this.statusState()?.provider ?? 'parakeet';
    let recording: VoiceRecording;
    try {
      recording = await asked;
    } catch (error) {
      if (ticket === this.ticket) {
        this.phaseState.set('idle');
        this.say(
          error instanceof VoiceRecorderError && error.reason === 'denied'
            ? deniedNotice()
            : translate('The microphone could not be used.'),
        );
      }
      return;
    }
    if (ticket !== this.ticket) {
      recording.cancel();
      return;
    }
    this.recordingProvider = provider;
    this.recordingServer = server;
    this.recording = recording;
    this.secondsState.set(0);
    this.phaseState.set('recording');
    this.clock = setInterval(() => {
      this.secondsState.update((seconds) => seconds + 1);
      if (this.secondsState() >= voiceMaxSeconds) {
        void this.finish(onText);
      }
    }, 1000);
  }

  async finish(onText: (text: string) => void): Promise<void> {
    const recording = this.recording;
    if (this.phaseState() !== 'recording' || recording === null) {
      return;
    }
    const ticket = this.ticket;
    const provider = this.recordingProvider;
    const server = this.recordingServer;
    this.stopClock();
    this.recording = null;
    this.phaseState.set('transcribing');
    try {
      const pcm = await recording.stop();
      if (ticket !== this.ticket || server !== this.serverId()) return;
      const text = pcm.length === 0 ? '' : await this.useCase.transcribe(pcm, provider);
      if (ticket !== this.ticket) {
        return;
      }
      if (text.length === 0) {
        this.say(translate('No words were heard.'));
      } else {
        onText(text);
      }
    } catch (error) {
      if (ticket === this.ticket) {
        const notReady = error instanceof GatewayRequestError && error.code === 'voice_not_ready';
        this.say(message(error, translate('The recording could not be written.')), notReady);
        if (notReady || (error instanceof GatewayRequestError && error.code === 'voice_changed')) {
          void this.refresh();
        }
      }
    } finally {
      if (ticket === this.ticket) {
        this.phaseState.set('idle');
      }
    }
  }

  private ready(): boolean {
    const state = this.statusState()?.state;
    if (state === 'ready') {
      return true;
    }
    this.phaseState.set('idle');
    this.say(
      state === undefined ? translate('The server could not be reached.') : notReady[state],
      state === 'missing' || state === 'failed',
    );
    return false;
  }

  cancel(): void {
    this.ticket += 1;
    this.stopClock();
    this.recording?.cancel();
    this.recording = null;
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

  private stopClock(): void {
    if (this.clock !== null) {
      clearInterval(this.clock);
      this.clock = null;
    }
  }
}

function message(error: unknown, fallback: string): string {
  return error instanceof GatewayRequestError && error.message.length > 0
    ? error.message
    : fallback;
}
