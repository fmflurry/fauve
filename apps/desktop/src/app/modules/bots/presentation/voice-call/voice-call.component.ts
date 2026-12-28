import { translate } from '@/core/i18n';
import { CdkDrag, CdkDragHandle } from '@angular/cdk/drag-drop';
import { NgTemplateOutlet } from '@angular/common';
import {
  mascotAppearance,
  messageMaxLength,
  shoppingIntent,
  type CallExcerpts,
  type SttProvider,
} from '@fauve/shared';
import { GatewayRequestError } from '../../core/models/gateway-request-error';
import {
  ChangeDetectionStrategy,
  ElementRef,
  TemplateRef,
  afterRenderEffect,
  viewChild,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { ServerEvent } from '@fauve/shared';
import { Preferences } from '@/core/preferences';
import { ConfirmDialog } from '../confirm-dialog/confirm-dialog.component';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '../../application/facades/bots.facade';
import { SessionsFacade } from '../../application/facades/sessions.facade';
import type { ChannelCall } from '../../application/services/channel-call';
import { VoiceFacade } from '../../application/facades/voice.facade';
import { callRequest, SpeechDetector, SpokenReply } from '../../core/rules/voice-call';
import { HomeViewState } from '../../core/rules/home-view';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { voiceClock } from '../../core/rules/voice-pcm';
import type {
  CallShare,
  CallTask,
  CallSpeaker,
  LiveCall,
  VoiceEvent,
} from '../../core/ports/voice.port';
import {
  companionStep,
  stepLabel,
  type CompanionWorkStep,
} from '../../core/rules/companion-activity';
import { readableGlow, type CallMood } from '../../core/rules/companion';
import { GolemPortrait } from '../golem-portrait/golem-portrait.component';
import { CallLine } from './call-line';
import { CallMeter } from './call-meter.component';
import { CallTasks } from './call-tasks.component';
import { CallResize, type CallSize } from './call-resize.component';

type CallTarget = {
  id: string;
  bot: string;
  channel: ChannelCall | null;
  server: string | null;
  url: string;
  identity: object;
};
type InterruptedCall = CallTarget & {
  worker: string;
  excerpts: CallExcerpts;
  requests: CallTask[];
  expires: number;
  messageId: string;
};

@Component({
  selector: 'fauve-voice-call',
  imports: [
    GolemPortrait,
    CallMeter,
    RouterLink,
    ConfirmDialog,
    CdkDrag,
    CdkDragHandle,
    NgTemplateOutlet,
    CallResize,
    CallTasks,
  ],
  templateUrl: './voice-call.component.html',
  styleUrls: ['./voice-call.component.css', './voice-call.panel.css', './voice-call.recovery.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:pagehide)': 'leave()',
  },
})
export class VoiceCall {
  protected readonly tr = translate;

  private readonly voice = inject(VoiceFacade);
  private readonly preferences = inject(Preferences);
  readonly consent = signal<((allow: boolean) => void) | null>(null);
  private async allowChannel(signal: AbortSignal): Promise<boolean> {
    const server = this.connection.activeId();
    const url = this.connection.current();
    if (this.preferences.allowsLiveChannels(server, url)) return true;
    const allowed = await new Promise<boolean>((resolve) => this.consent.set(resolve));
    if (!this.valid(signal)) return false;
    this.consent.set(null);
    if (allowed) this.preferences.allowLiveChannels(server, url);
    return allowed;
  }
  private readonly bots = inject(BotsFacade);
  private readonly sessions = inject(SessionsFacade);
  private readonly connection = inject(GatewayConnection);
  // A new pairing on the same host must not inherit the previous caller's words.
  private readonly identity = computed(() => {
    this.connection.token();
    return {};
  });
  private readonly call = signal<
    | (CallTarget & {
        controller: AbortController;
        attempt?: string;
        interrupted?: CallExcerpts;
      })
    | null
  >(null);
  protected readonly recovery = signal<InterruptedCall | null>(null);
  private readonly target = computed(() => this.call() ?? this.recovery());
  readonly bot = computed(() => this.workers().find((bot) => bot.id === this.target()?.bot));
  protected readonly offline = this.bots.offline;
  protected readonly draft = signal<string | null>(null);
  protected readonly sending = signal(false);
  protected readonly messageLimit = messageMaxLength;
  protected readonly recipient = computed(() => {
    const saved = this.recovery();
    return saved?.channel ? this.name() : this.workers().find((b) => b.id === saved?.worker)?.name;
  });
  private requests: CallTask[] = [];
  private lastWorker?: string;
  private expiry?: ReturnType<typeof setTimeout>;
  private readonly recoveryPanel = viewChild.required<TemplateRef<unknown>>('recoveryPanel');
  readonly name = computed(() => {
    const channel = this.target()?.channel;
    return channel ? '#' + channel.title() : this.bot()?.name;
  });
  readonly active = computed(() => this.call() !== null);
  readonly minimized = signal(false);
  private readonly sidebar = inject(SidebarState);
  private readonly home = inject(HomeViewState);
  protected readonly line = inject(CallLine);
  private takeShare(): CallShare | null {
    const share = this.line.pending();
    if (share) this.line.pending.set(null);
    return share;
  }
  private readonly template = viewChild.required<TemplateRef<unknown>>('panel');
  protected readonly bounds = viewChild<ElementRef<HTMLElement>>('bounds');
  /**
   * The golem of this call stands on the page with its telephone: the controls go under its feet.
   * The panel of a golem covers that page, so they float above it: the microphone stays in reach.
   */
  protected readonly docked = computed(() => {
    const call = this.target();
    return (
      call !== null &&
      call.channel === null &&
      this.home.onStage()?.botId === call.bot &&
      !this.sidebar.panelOpen()
    );
  });
  readonly size = signal<CallSize | null>(null);
  readonly expandedSize = computed(() => (this.minimized() || this.docked() ? null : this.size()));
  readonly captions = signal<{ speaker: string; text: string; owner: boolean; shared?: string }[]>(
    [],
  );
  private readonly panel = viewChild(CdkDrag);
  protected readonly glow = computed(() => {
    const bot = this.bot();
    return bot === undefined ? null : readableGlow(mascotAppearance(bot.id, bot.appearance).eyes);
  });
  private readonly transcript = viewChild<ElementRef<HTMLElement>>('transcript');
  private follow = true;

  private caption(
    role: 'user' | 'assistant',
    text: string,
    speaker = this.bot()?.name,
    shared?: string,
  ): void {
    const owner = role === 'user';
    this.captions.update((rows) => [
      ...rows.slice(-99),
      {
        speaker: owner ? translate('You') : (speaker ?? translate('Agent')),
        owner,
        text,
        shared,
      },
    ]);
  }

  onScroll(list: HTMLElement): void {
    this.follow = list.scrollHeight - list.scrollTop - list.clientHeight < 16;
  }

  toggleWindow(): void {
    this.follow = true;
    this.minimized.update((value) => !value);
  }
  readonly companion = signal(false);
  readonly thinking = signal(false);
  readonly workers = this.bots.bots;
  readonly workerId = signal('');
  readonly tasks = signal<CallTask[]>([]);
  readonly worker = computed(
    () => this.workers().find((b) => b.id === this.workerId()) ?? this.bot(),
  );
  readonly working = computed(() => this.bots.busyIds().has(this.worker()?.id ?? ''));
  readonly needsApproval = computed(() => this.bots.approvalIds().has(this.worker()?.id ?? ''));
  readonly muted = signal(false);
  readonly talking = signal(false);
  readonly hearing = signal(false);
  readonly ready = signal(false);
  protected readonly sounding = computed(() => this.talking() || (this.hearing() && !this.muted()));
  private readonly mood = computed<CallMood>(() => {
    if (!this.ready()) return 'dialing';
    if (this.talking()) return 'speaking';
    if (this.muted()) return 'muted';
    if (this.hearing()) return 'hearing';
    return this.thinking() || this.pending() > 0 ? 'thinking' : 'listening';
  });
  readonly pending = signal(0);
  readonly error = signal('');
  readonly settings = signal(false);
  readonly seconds = signal(0);
  readonly duration = computed(() => voiceClock(this.seconds()));
  private readonly preparation = linkedSignal<CompanionWorkStep | null>(() => {
    const call = this.call();
    if (!call || call.channel || !this.thinking()) return null;
    const startedAt = Date.now();
    return {
      id: call.id + '-' + startedAt,
      startedAt,
      step: companionStep(translate('Preparing my reply'), 'reasoning'),
    };
  });
  private readonly progress = computed(() => {
    const call = this.call();
    if (
      !call ||
      call.channel ||
      !this.ready() ||
      this.pending() ||
      this.muted() ||
      this.hearing() ||
      this.talking() ||
      this.needsApproval()
    )
      return null;
    return this.bots.callWork(call.id) ?? this.preparation();
  });
  readonly label = computed(() => {
    if (!this.ready()) return translate('Connecting…');
    if (this.muted()) return translate('Microphone off');
    if (this.hearing()) return translate('Hearing you');
    if (this.pending()) return translate('Transcribing…');
    if (this.talking()) return translate('Speaking');
    const work = this.progress();
    if (work) {
      const { action, text } = work.step;
      return this.docked() && !this.line.unrolled() ? stepLabel(action) : text;
    }
    const channel = this.call()?.channel;
    if (channel)
      return channel.waiting() ? translate('Waiting for the channel') : translate('Listening');
    if (this.needsApproval()) return translate('Review the request in chat');
    if (this.companion()) return translate('Listening');
    if (this.working()) return translate('Waiting for a reply');
    return translate('Listening');
  });
  private live?: LiveCall;
  readonly realtime = signal(false);
  readonly reserved = signal(0);
  readonly activity = signal<{ time: string; turn: number; message: string }[]>([]);
  readonly channelWork = signal(0);
  private track?: MediaStreamTrack;
  private speaker?: CallSpeaker;
  private detector = new SpeechDetector();
  private reading: string | null = null;
  private reply = new SpokenReply();
  private lastId = '';
  private serial = Promise.resolve();
  private prepared = Promise.resolve(false);
  readonly provider = signal<SttProvider>('parakeet');
  private preview?: Promise<string | null>;
  private revision = 0;
  private results: string[] = [];
  private openingRequest: string | null = null;
  private spokenUpdate: string | null = null;
  private play(text: string, speaker?: string): void {
    try {
      if (!this.speaker) return;
      this.speaker.say(text);
      this.caption('assistant', text, speaker);
    } catch {
      this.settings.set(true);
      this.fail(translate('Speech playback failed. Check your voice settings.'));
    }
  }
  private readResults(): void {
    if (this.hearing() || this.thinking() || this.pending()) return;
    for (const text of this.results.splice(0)) this.play(text, this.worker()?.name);
  }
  private onWorker(event: VoiceEvent): void {
    if (this.realtime()) return this.live?.worker(event);
    if (event.type === 'voice.delivery') return;
    if (!this.companion()) return this.onEvent(event);
    if (event.type === 'chat.ack') {
      this.openingRequest = event.requestId;
      return;
    }
    // The golem streams its own short introduction before the first tool.
    // Ignore partial text, tool labels and subsequent progress reports.
    if (
      event.type === 'chat.message' &&
      event.requestId === this.openingRequest &&
      event.message.role === 'assistant'
    ) {
      this.openingRequest = null;
      if (this.hearing() || this.pending() || this.thinking() || this.talking()) return;
      const parts = new SpokenReply().finish(event.message.content);
      if (parts.length === 1 && parts[0]) {
        this.spokenUpdate = event.message.id;
        this.play(parts[0], this.worker()?.name);
      }
      return;
    }
    if (event.type === 'chat.done') {
      if (event.assistantMessage.id === this.spokenUpdate) return;
      const spoken = new SpokenReply().finish(event.assistantMessage.content);
      if (!spoken.length) spoken.push('Le résultat est disponible dans la conversation.');
      this.results.push(spoken.slice(0, 3).join(' '));
      this.readResults();
    } else if (event.type === 'chat.error') this.error.set(event.message);
    else if (event.type === 'chat.routed' && (event.mode === 'queued' || event.mode === 'steered'))
      this.error.set(translate('The reply will appear in chat.'));
  }
  private epoch = 0;
  constructor() {
    afterRenderEffect((cleanup) => {
      const panel = this.panel();
      if (!panel) return;
      const docked = this.docked();
      const element = panel.getRootElement();
      const list = this.transcript()?.nativeElement;
      const observer = new ResizeObserver(() => {
        if (!docked) panel.resetToBoundary();
        if (list && this.follow) list.scrollTop = list.scrollHeight;
      });
      if (list) observer.observe(list);
      observer.observe(element);
      observer.observe(element.parentElement!);
      cleanup(() => observer.disconnect());
    });
    afterRenderEffect(() => {
      const list = this.transcript()?.nativeElement;
      if (list && this.captions().length && this.follow) list.scrollTop = list.scrollHeight;
    });
    effect(() => {
      const bot = this.bot();
      const line = this.captions().at(-1);
      this.voice.onCall.set(
        bot === undefined || !this.active()
          ? null
          : {
              botId: bot.id,
              mood: this.mood(),
              label: this.label(),
              work: this.progress(),
              caption: line === undefined ? null : { text: line.text, owner: line.owner },
            },
      );
    });
    effect(() => {
      this.line.panel.set(
        this.docked() ? (this.active() ? this.template() : this.recoveryPanel()) : null,
      );
      this.line.unrolled.set(this.docked() && !this.minimized() && this.captions().length > 0);
    });
    effect(() => {
      const call = this.call();
      const worker = this.worker();
      this.line.destination.set(
        call && worker && this.ready()
          ? {
              botId: call.bot,
              channelId: call.channel?.id,
              workerId: worker.id,
              name: call.channel ? '#' + call.channel.title() : worker.name,
            }
          : null,
      );
    });
    // Stay in the click gesture so WebKit can open the audio contexts.
    this.voice.callRequested
      .pipe(takeUntilDestroyed())
      .subscribe((channel) => void this.start(channel));
    effect(() => {
      const target = this.target();
      if (!target) return;
      if (!this.available(target)) untracked(() => this.leave());
      else if (this.active() && this.offline())
        untracked(() => this.fail(translate('Voice connection lost.')));
    });
    inject(DestroyRef).onDestroy(() => {
      this.leave();
      this.voice.onCall.set(null);
      this.line.panel.set(null);
      this.line.destination.set(null);
      this.line.unrolled.set(false);
    });
  }
  private available(call: CallTarget): boolean {
    return (
      this.bot()?.id === call.bot &&
      this.identity() === call.identity &&
      this.connection.activeId() === call.server &&
      this.connection.current() === call.url
    );
  }
  private valid(signal: AbortSignal): boolean {
    const call = this.call();
    return (
      !signal.aborted &&
      call?.controller.signal === signal &&
      !this.offline() &&
      this.available(call)
    );
  }
  private async start(channel: ChannelCall | null, saved?: InterruptedCall): Promise<void> {
    const botId = saved?.bot ?? channel?.bearerId ?? this.bots.selectedBotId();
    const bot = this.workers().find((b) => b.id === botId);
    if (!bot || this.active() || this.sending()) return;
    this.error.set('');
    this.settings.set(false);
    if (this.voice.phase() !== 'idle')
      return this.fail(translate('Finish dictating before starting a call.'));
    if (!window.isSecureContext)
      return this.fail(translate('Open Fauve over HTTPS to use the microphone.'));
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext)
      return this.fail(translate('Voice calls are unavailable in this browser.'));
    const controller = new AbortController();
    const { signal } = controller;
    const id = saved?.id ?? crypto.randomUUID();
    const attempt = saved ? crypto.randomUUID() : undefined;
    const interrupted = saved && this.excerpts(saved);
    this.dismiss();
    this.requests = saved && saved.expires > Date.now() ? saved.requests : [];
    this.lastWorker = undefined;
    this.workerId.set(saved?.worker ?? '');
    this.call.set({
      id,
      attempt,
      interrupted,
      identity: this.identity(),
      controller,
      bot: bot.id,
      channel,
      server: this.connection.activeId(),
      url: this.connection.current(),
    });
    this.voice.calling.set(true);
    if (this.docked()) this.minimized.set(true);
    this.provider.set('parakeet');
    let question = false;
    this.detector = new SpeechDetector(
      (pcm) => {
        question = false;
        const preview =
          pcm && this.provider() === 'parakeet'
            ? this.voice.transcribe(pcm).catch(() => null)
            : undefined;
        this.preview = preview;
        void preview?.then((text) => {
          if (this.preview === preview) question = text?.trim().endsWith('?') ?? false;
        });
      },
      () => question,
    );
    if (channel) {
      channel.listen(
        signal,
        (text) => {
          if (!this.valid(signal)) return;
          this.results.push(...new SpokenReply().finish(text));
          this.readResults();
        },
        () => {
          if (this.valid(signal))
            this.fail(translate('Call ended. Check the channel and its bearer.'));
        },
      );
      if (signal.aborted) return;
    } else {
      const sub = this.bots.speech.subscribe(({ callId, event }) => {
        if (callId === id && this.valid(signal)) this.onWorker(event);
      });
      signal.addEventListener('abort', () => sub.unsubscribe(), { once: true });
    }
    try {
      const { context, speaker } = this.voice.audio.openPlayback(signal);
      const status = await this.voice.warm();
      if (!this.valid(signal)) return;
      if (status.live && status.provider === 'voxtral' && (!channel || status.liveChannels)) {
        this.realtime.set(true);
        if (channel && !(await this.allowChannel(signal))) {
          if (this.valid(signal)) this.end();
          return;
        }
        if (!this.valid(signal)) return;
        this.provider.set('voxtral');
        const live = await this.voice.live({
          context,
          botId: bot.id,
          callId: id,
          attempt,
          interrupted,
          previousTasks: this.requests,
          requests: (tasks) => {
            if (this.valid(signal)) this.requests = tasks;
          },
          channel: channel
            ? {
                id: channel.id,
                device: channel.device,
                shareContext: true,
                working: (count) => {
                  if (this.valid(signal)) this.channelWork.set(count);
                },
              }
            : undefined,
          signal,
          tasks: (tasks) => {
            if (this.valid(signal)) this.tasks.set(tasks);
          },
          trace: (turn, message) => {
            if (!this.valid(signal)) return;
            const time = this.duration();
            this.activity.update((rows) => [{ time, turn, message }, ...rows.slice(0, 49)]);
          },
          takeShare: () => (this.valid(signal) ? this.takeShare() : null),
          captureDestination: (sharedWorker) => {
            const requestId = crypto.randomUUID();
            const selection = saved || sharedWorker ? null : this.sessions.captureTarget(bot.id);
            const worker = sharedWorker ?? this.worker()?.id ?? bot.id;
            return () => {
              const target = selection?.current();
              const workerId = target ? bot.id : worker;
              return {
                requestId,
                workerId,
                explicit: !!target,
                send: (text, attachments) => {
                  if (
                    !this.valid(signal) ||
                    this.muted() ||
                    !this.bots.send(
                      text,
                      undefined,
                      false,
                      target,
                      attachments,
                      id,
                      workerId,
                      requestId,
                    )
                  )
                    return false;
                  this.lastWorker = workerId;
                  if (target) selection?.consume();
                  return true;
                },
              };
            };
          },
          caption: (role, text, shared) => {
            if (this.valid(signal)) this.caption(role, text, undefined, shared);
          },
          state: (hearing, thinking, talking) => {
            if (!this.valid(signal)) return;
            this.hearing.set(hearing);
            this.thinking.set(thinking);
            this.talking.set(talking);
          },
          cost: (cents) => {
            if (this.valid(signal)) this.reserved.set(cents);
          },
          error: (message) => {
            if (this.valid(signal)) this.error.set(message);
          },
          ended: (message) => {
            if (this.valid(signal)) this.fail(message);
          },
        });
        if (!this.valid(signal)) return;
        this.live = live;
        this.companion.set(!channel);
      } else {
        if (!window.AudioWorkletNode)
          return this.fail(translate('Voice calls are unavailable in this browser.'));

        if (status.state === 'ready') {
          this.provider.set(status.provider ?? 'parakeet');
          // Older gateways only offered the device voice.
          const settings = status.speech ?? { engine: 'system', voice: null, rate: 1 };
          if (settings.engine === 'kokoro' && status.synthesis?.state !== 'ready') {
            this.settings.set(true);
            return this.fail(
              status.synthesis?.state === 'installing'
                ? translate('Kokoro is still installing.')
                : translate('Install Kokoro or choose a system voice to start a call.'),
            );
          }
          if (
            settings.engine === 'system' &&
            (!window.speechSynthesis || !window.SpeechSynthesisUtterance)
          ) {
            this.settings.set(true);
            return this.fail(
              translate('System voices are unavailable. Choose Kokoro in Voice settings.'),
            );
          }
          this.speaker = speaker(
            settings,
            (value) => this.talking.set(value),
            () => {
              this.settings.set(true);
              this.fail(translate('Speech playback failed. Check your voice settings.'));
            },
          );
        } else {
          this.settings.set(true);
          return this.fail(
            status.state === 'unsupported'
              ? translate('This server does not support speech recognition.')
              : status.state === 'installing'
                ? translate('Speech recognition is still installing.')
                : translate('Install voice dictation on the server to call an agent.'),
          );
        }
        const capture = this.voice.audio.listen(
          signal,
          (frame) => this.frame(frame, signal),
          () => {
            if (!signal.aborted) this.fail(translate('Microphone disconnected.'));
          },
        );
        if (!channel)
          this.prepared = this.voice
            .converse({ botId: bot.id, callId: id, attempt, prepare: true, signal })
            .then((result) => {
              const ready = result === 'ready';
              if (this.valid(signal)) this.companion.set(ready);
              return ready;
            })
            .catch(() => {
              if (this.valid(signal)) this.fail(translate('Could not start the call. Try again.'));
              return false;
            });
        const track = await capture;
        if (!this.valid(signal)) return;
        this.track = track;
      }
      this.ready.set(true);
      const started = Date.now();
      const timer = setInterval(
        () => this.seconds.set(Math.floor((Date.now() - started) / 1000)),
        1000,
      );
      signal.addEventListener('abort', () => clearInterval(timer), { once: true });
    } catch (error) {
      if (!signal.aborted)
        this.fail(
          error instanceof DOMException && error.name === 'NotAllowedError'
            ? translate('Allow microphone access to start a call.')
            : error instanceof GatewayRequestError
              ? error.message
              : this.realtime()
                ? translate(
                    'Could not connect to Mistral. Check Voice settings and microphone access.',
                  )
                : translate('Could not start the call. Check the server and microphone.'),
        );
    }
  }
  private frame(frame: Float32Array, signal: AbortSignal): void {
    if (!this.ready() || this.muted() || !this.valid(signal)) return;
    const heard = this.detector.push(frame, this.talking());
    if (!heard) return;
    if (heard === 'limit')
      return this.fail(
        translate('No pause detected for a minute. Try a quieter space or a shorter message.'),
      );
    if (heard === 'start') {
      this.hearing.set(true);
      this.interrupt();
      return;
    }
    this.hearing.set(false);
    if (this.pending() >= 3)
      return this.fail(translate('Transcription is falling behind. Please call again.'));
    this.pending.update((n) => n + 1);
    const epoch = this.epoch;
    const preview = this.preview;
    this.preview = undefined;
    const revision = this.revision;
    const call = this.call();
    if (!call) return;
    const staged = this.line.pending();
    const selectedWorker = this.worker()?.id ?? call.bot;
    const selection = call.channel || call.attempt ? null : this.sessions.captureTarget(call.bot);
    const provider = this.provider();
    // Speculative retries are local only. An ambiguous remote failure may be billed.
    const recognized =
      preview ?? this.voice.transcribe(heard, provider).catch((error: unknown) => ({ error }));
    this.serial = this.serial.then(async () => {
      if (!this.valid(signal) || epoch !== this.epoch) return;
      let transcribed = false;
      try {
        const early = await recognized;
        if (!this.valid(signal) || epoch !== this.epoch) return;
        if (early && typeof early !== 'string') throw early.error;
        const words = (
          preview && !early ? await this.voice.transcribe(heard, provider) : (early ?? '')
        ).trim();
        if (!this.valid(signal) || epoch !== this.epoch || !words) return;
        this.pending.update((n) => n - 1);
        transcribed = true;
        const share = staged && this.line.pending() === staged ? staged : null;
        const request = callRequest(words, share);
        if (request.length > messageMaxLength) {
          this.error.set(translate('Too long to send together. Try a shorter instruction.'));
          return;
        }
        if (share) this.takeShare();
        this.caption('user', words, undefined, share?.label);
        this.thinking.set(true);
        this.error.set('');
        if (call.channel) {
          await call.channel.send(request, revision === this.revision, share?.attachments);
          return;
        }
        const worker = share?.workerId ?? selectedWorker;
        const target = share ? undefined : selection?.current();
        // A transfer to a different golem still needs the gateway's redaction check.
        const direct = worker === call.bot && (share || shoppingIntent(words)?.type === 'add');
        if (!target && !direct && (await this.prepared)) {
          if (!this.valid(signal) || epoch !== this.epoch) return;
          const answer = await this.voice.converse({
            callId: call.id,
            attempt: call.attempt,
            interrupted: call.interrupted,
            botId: call.bot,
            signal,
            content: request,
            shared: !!share,
            external: worker !== call.bot,
            working: this.working(),
            event: (event) => {
              if (!this.valid(signal)) return;
              if (this.revision !== revision) return;
              if (event.type === 'chat.status') {
                this.preparation.update(
                  (current) =>
                    current && {
                      ...current,
                      step: companionStep(event.status, event.kind),
                    },
                );
              }
              this.onEvent(event);
            },
          });
          if (answer !== 'worker') return;
        }
        if (!this.valid(signal) || epoch !== this.epoch) return;
        if (
          !this.bots.send(
            request,
            undefined,
            false,
            target,
            share?.attachments.length ? share.attachments : undefined,
            call.id,
            target ? call.bot : worker,
          )
        )
          return this.fail(translate('Could not send your message.'));
        this.lastWorker = target ? call.bot : worker;
        if (target) selection?.consume();
      } catch (error) {
        if (this.valid(signal) && epoch === this.epoch)
          this.error.set(
            transcribed
              ? call.channel
                ? translate('Could not confirm delivery. Check the channel.')
                : translate('No reply. Please repeat your request.')
              : error instanceof GatewayRequestError
                ? error.message
                : translate('Could not transcribe speech. Try again.'),
          );
      } finally {
        if (!signal.aborted) {
          this.thinking.set(false);
          if (!transcribed && epoch === this.epoch) this.pending.update((n) => n - 1);
          this.readResults();
        }
      }
    });
  }
  private onEvent(event: ServerEvent): void {
    if (!('requestId' in event)) return;
    if (
      event.type === 'chat.ack' ||
      (event.type === 'chat.message' && event.message.role === 'user')
    ) {
      this.error.set('');
      this.reading = event.requestId;
      this.reply = new SpokenReply();
      this.lastId = '';
    }

    if (event.type === 'chat.routed' && (event.mode === 'queued' || event.mode === 'steered')) {
      this.error.set(translate('The reply will appear in chat.'));
    }
    if (this.reading !== event.requestId || this.hearing()) return;
    let pieces: string[] = [];
    if (event.type === 'chat.delta') pieces = this.reply.push(event.delta);
    if (event.type === 'chat.message' || event.type === 'chat.done') {
      const message = event.type === 'chat.done' ? event.assistantMessage : event.message;
      if (message.role !== 'assistant' || this.lastId === message.id) return;
      this.lastId = message.id;
      pieces = this.reply.finish(message.content);
      this.reply = new SpokenReply();
    }
    for (const sentence of pieces) this.play(sentence);
  }
  interrupt(): void {
    this.live?.interrupt();
    this.revision++;
    this.openingRequest = null;
    this.call()?.channel?.interrupt();
    this.speaker?.stop();
    this.reading = null;
    this.reply = new SpokenReply();
  }
  toggleMute(): void {
    if (this.live) {
      const live = this.live;
      this.muted.update((m) => !m);
      void live.mute(this.muted()).catch(() => {
        if (this.live === live) this.fail(translate('Could not control the microphone.'));
      });
      return;
    }
    if (!this.track) return;
    this.muted.update((m) => !m);
    this.track.enabled = !this.muted();
    this.preview = undefined;
    this.detector.reset();
    this.hearing.set(false);
    this.epoch++;
    this.pending.set(0);
    this.readResults();
  }
  protected leave(): void {
    this.end();
    this.dismiss();
  }
  protected dismiss(): void {
    clearTimeout(this.expiry);
    this.recovery.set(null);
    this.draft.set(null);
    this.sending.set(false);
    this.error.set('');
    this.activity.set([]);
  }
  private excerpts(saved: InterruptedCall): CallExcerpts {
    return Date.now() < saved.expires ? saved.excerpts : [];
  }
  protected retry(): void {
    const saved = this.recovery();
    if (!saved || !this.available(saved) || !this.recipient() || this.offline() || this.sending())
      return;
    void this.start(saved.channel, saved);
  }
  protected async sendFollowUp(): Promise<void> {
    const saved = this.recovery();
    const text = this.draft()?.trim();
    if (!saved || !text || this.sending() || !this.recipient() || !this.available(saved)) return;
    this.sending.set(true);
    try {
      if (saved.channel)
        await saved.channel.followUp(
          text,
          saved.messageId,
          () => this.recovery() === saved && this.available(saved),
        );
      else if (
        !this.bots.followUp(text, saved.worker, saved.messageId, {
          callId: saved.id,
          interrupted: saved.worker === saved.bot ? this.excerpts(saved) : [],
          expires: saved.expires,
        })
      )
        throw new Error('Outbox full');
      if (this.recovery() === saved) this.dismiss();
    } catch {
      if (this.recovery() === saved)
        this.error.set(
          translate('Could not confirm delivery. Check the conversation before retrying.'),
        );
    } finally {
      if (this.recovery() === saved) this.sending.set(false);
    }
  }
  private fail(message: string): void {
    const call = this.call();
    if (call && this.available(call)) {
      const excerpts: CallExcerpts = [
        ...(call.interrupted ?? []),
        ...this.captions().map((line) => ({
          role: line.owner ? ('user' as const) : ('assistant' as const),
          text: line.text.trim().slice(0, 600),
        })),
      ]
        .filter((line) => line.text)
        .slice(-8);
      const ttl = 10 * 60_000;
      const saved: InterruptedCall = {
        id: call.id,
        bot: call.bot,
        server: call.server,
        url: call.url,
        identity: call.identity,
        channel: call.channel,
        worker: this.lastWorker ?? this.worker()?.id ?? call.bot,
        requests: this.requests.map((task) => ({ ...task, label: task.label.slice(0, 200) })),
        excerpts,
        expires: Date.now() + ttl,
        messageId: crypto.randomUUID(),
      };
      this.recovery.set(saved);
      this.expiry = setTimeout(() => {
        saved.excerpts = [];
        saved.requests = [];
      }, ttl);
    }
    this.end();
    this.error.set(message);
  }
  end(): void {
    const call = this.call();
    if (!call) return;
    if (
      !this.realtime() &&
      !call.channel &&
      this.connection.activeId() === call.server &&
      this.connection.current() === call.url
    ) {
      void this.voice
        .converse({
          botId: call.bot,
          callId: call.id,
          attempt: call.attempt,
          end: true,
          signal: AbortSignal.timeout(3000),
        })
        .catch(() => {});
    }
    this.consent()?.(false);
    this.consent.set(null);
    this.live = undefined;
    this.realtime.set(false);
    this.reserved.set(0);
    this.channelWork.set(0);
    this.tasks.set([]);
    this.line.pending.set(null);
    this.line.destination.set(null);
    this.requests = [];
    this.lastWorker = undefined;
    this.talking.set(false);
    this.companion.set(false);
    this.workerId.set('');
    this.results = [];
    this.spokenUpdate = null;
    this.thinking.set(false);
    this.call.set(null);
    this.captions.set([]);
    this.minimized.set(false);
    this.size.set(null);
    this.follow = true;
    this.error.set('');
    call.controller.abort();
    this.interrupt();
    this.speaker = undefined;
    this.track = undefined;
    this.serial = Promise.resolve();
    this.epoch++;
    this.preview = undefined;
    this.detector.reset();
    this.ready.set(false);
    this.hearing.set(false);
    this.muted.set(false);
    this.seconds.set(0);
    this.pending.set(0);
    this.voice.calling.set(false);
  }
}
