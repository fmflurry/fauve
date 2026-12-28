import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import {
  defaultSpeech,
  kokoroVoices,
  speechRateMin,
  speechRateMax,
  speechSettingsSchema,
  type SpeechSettings,
  type VoiceStatus,
} from '@fauve/shared';
import { ServerSettingsFacade } from '../../application/facades/server-settings.facade';
import { VoiceFacade } from '../../application/facades/voice.facade';

@Component({
  selector: 'fauve-speech-settings',
  templateUrl: './speech-settings.component.html',
  styleUrl: './speech-settings.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SpeechSettingsCard {
  protected readonly tr = translate;

  private readonly server = inject(ServerSettingsFacade);
  private readonly voice = inject(VoiceFacade);
  readonly calling = this.voice.calling;
  readonly saved = computed(() => this.server.settings()?.speech ?? defaultSpeech);
  readonly draft = linkedSignal<SpeechSettings>(() => this.saved());
  readonly dirty = computed(() => {
    const saved = this.saved();
    const draft = this.draft();
    return (
      saved.engine !== draft.engine || saved.voice !== draft.voice || saved.rate !== draft.rate
    );
  });
  readonly min = speechRateMin;
  readonly max = speechRateMax;
  readonly status = signal<VoiceStatus | null>(null);
  readonly saving = signal(false);
  readonly message = signal('');
  readonly error = signal('');
  readonly playing = signal(false);
  private readonly local = signal(this.voice.audio.voices());
  readonly choices = computed(() => {
    if (this.draft().engine === 'kokoro') return Object.entries(kokoroVoices);
    const options = new Map<string, string>([['', translate('Automatic · French')]]);
    for (const v of this.local()) options.set(v.id, v.name);
    const selected = this.draft().voice;
    if (selected && !options.has(selected))
      options.set(selected, translate('Unavailable here · using automatic'));
    return Array.from(options);
  });
  readonly canPlay = computed(() =>
    this.draft().engine === 'kokoro' ? this.status()?.state === 'ready' : this.local().length > 0,
  );
  private poll?: ReturnType<typeof setTimeout>;
  private readonly destroyed = inject(DestroyRef);
  private preview?: AbortController;

  constructor() {
    const refresh = () => this.local.set(this.voice.audio.voices());
    const unsubscribe = this.voice.audio.watchVoices(refresh);
    this.destroyed.onDestroy(() => {
      unsubscribe();
      clearTimeout(this.poll);
      this.stop();
    });
    void this.check();
  }
  async check(install = false): Promise<void> {
    if (install) this.status.set(null);
    try {
      const status = await this.voice.kokoro(install);
      if (this.destroyed.destroyed) return;
      this.status.set(status);
      if (status.state === 'installing') this.poll = setTimeout(() => void this.check(), 1500);
    } catch {
      this.status.set({
        state: 'failed',
        message: translate('Could not reach the server.'),
        progress: null,
      });
    }
  }
  engine(engine: string): void {
    this.local.set(this.voice.audio.voices());
    const rate = this.draft().rate;
    this.change(engine === 'system' ? { engine, voice: null, rate } : { ...defaultSpeech, rate });
  }
  chooseVoice(id: string): void {
    const result = speechSettingsSchema.safeParse({ ...this.draft(), voice: id || null });
    if (result.success) this.change(result.data);
  }
  change(settings: SpeechSettings): void {
    this.stop();
    this.error.set('');
    this.message.set('');
    this.draft.set(settings);
  }
  rate(value: number): void {
    this.change({ ...this.draft(), rate: value });
  }
  save(): void {
    this.stop();
    this.saving.set(true);
    this.error.set('');
    this.server.update(
      { speech: this.draft() },
      () => {
        this.saving.set(false);
        this.error.set(translate('Could not save the voice settings.'));
      },
      () => {
        this.saving.set(false);
        this.message.set(translate('Saved for the next call.'));
      },
    );
  }
  stop(): void {
    this.preview?.abort();
    this.preview = undefined;
    this.playing.set(false);
  }
  listen(): void {
    if (this.playing()) return this.stop();
    const controller = new AbortController();
    this.preview = controller;
    this.playing.set(true);
    this.error.set('');
    const fail = () => {
      if (controller.signal.aborted) return;
      this.stop();
      this.error.set(
        translate('Could not play this voice. Try another voice or check the server.'),
      );
    };
    try {
      const speaker = this.voice.audio.openPlayback(controller.signal).speaker(
        this.draft(),
        (talking) => {
          if (!talking && !controller.signal.aborted) this.stop();
        },
        fail,
      );
      controller.signal.addEventListener('abort', () => speaker.stop(), { once: true });
      speaker.say('Bonjour, je peux continuer à discuter avec toi pendant que je travaille.');
    } catch {
      fail();
    }
  }
}
