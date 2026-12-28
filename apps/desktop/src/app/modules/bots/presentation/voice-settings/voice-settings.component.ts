import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  effect,
  signal,
  untracked,
} from '@angular/core';
import {
  defaultVoxtralModels,
  originalVoxtralModels,
  type VoxtralCatalog,
  type VoxtralModels,
  sttUpdateSchema,
  voxtralSecondsPerCent,
  type LiveSettings,
  type SttProvider,
  type SttView,
} from '@fauve/shared';
import { GatewayRequestError } from '../../core/models/gateway-request-error';
import { VoiceFacade } from '@/modules/bots/application/facades/voice.facade';

type VoiceSection = 'recognition' | 'calls';

function savedModels(view: SttView): VoxtralModels {
  return view.models ?? (view.keySet ? originalVoxtralModels : defaultVoxtralModels);
}

const builtIn: VoxtralCatalog = {
  dictation: [
    defaultVoxtralModels.dictation,
    'voxtral-mini-transcribe-3-1',
    originalVoxtralModels.dictation,
    'voxtral-mini-transcribe-3-0',
  ],
  realtime: [defaultVoxtralModels.realtime, originalVoxtralModels.realtime],
  speech: [defaultVoxtralModels.speech, originalVoxtralModels.speech],
};

function modelLabel(id: string): string {
  const size = id.startsWith('voxtral-small-') ? 'Small' : 'Mini';
  const version = id.split('-').slice(-2).join('.');
  return `Voxtral ${size} ${version}`;
}

@Component({
  selector: 'fauve-voice-settings',
  templateUrl: './voice-settings.component.html',
  styleUrl: './voice-settings.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VoiceSettings {
  protected readonly tr = translate;

  private readonly voice = inject(VoiceFacade);

  readonly panel = input<'recognition' | 'conversation'>();
  readonly status = this.voice.status;
  readonly error = this.voice.statusError;
  readonly percent = computed(() => Math.round((this.status()?.progress ?? 0) * 100));
  readonly summary = computed(() => {
    const status = this.status();
    switch (status?.state) {
      case 'ready':
        return translate('Installed. The microphone beside the message field writes what you say.');
      case 'installing':
        return translate('Downloading… {0}%', this.percent());
      case 'failed':
        return translate('The install failed: {0}', status.message ?? translate('unknown reason'));
      case 'missing':
        return translate('Not installed. The download is about 490 MB.');
      case 'unsupported':
        return translate('This server cannot run the speech model.');
      default:
        return translate('Checking…');
    }
  });
  readonly announcement = computed(() => {
    switch (this.status()?.state) {
      case 'ready':
        return translate('The speech model is installed');
      case 'installing':
        return translate('Downloading the speech model');
      case 'failed':
        return translate('The speech model install failed');
      default:
        return '';
    }
  });

  readonly saved = signal<SttView | null>(null);
  readonly provider = signal<SttProvider>('parakeet');
  readonly callModels = [
    {
      role: 'realtime',
      get label() {
        return translate('Live transcription model');
      },
    },
    {
      role: 'speech',
      get label() {
        return translate('Speech synthesis model');
      },
    },
  ] as const;
  readonly models = signal<VoxtralModels>(defaultVoxtralModels);
  readonly catalog = signal<VoxtralCatalog | null>(null);
  readonly catalogStatus = signal('');
  readonly refreshing = signal(false);
  readonly choices = computed(() => {
    const saved = this.saved();
    const catalog = this.catalog();
    const options = (role: keyof VoxtralModels) => {
      const available = catalog?.[role];
      const ids = new Set([
        ...(available?.length ? available : builtIn[role]),
        this.models()[role],
      ]);
      if (saved) ids.add(savedModels(saved)[role]);
      return [...ids].map((id) => ({
        id,
        label:
          modelLabel(id) + (available && !available.includes(id) ? translate(' · Unlisted') : ''),
      }));
    };
    return {
      dictation: options('dictation'),
      realtime: options('realtime'),
      speech: options('speech'),
    };
  });

  selectModel(role: keyof VoxtralModels, id: string): void {
    this.models.update((current) => ({ ...current, [role]: id }));
  }

  async refreshModels(): Promise<void> {
    const ticket = this.request;
    this.refreshing.set(true);
    this.catalogStatus.set('');
    try {
      const catalog = await this.voice.voxtralCatalog();
      if (ticket !== this.request) return;
      this.catalog.set(catalog);
      this.catalogStatus.set(translate('Models checked against your Studio account.'));
    } catch {
      if (ticket === this.request)
        this.catalogStatus.set(
          translate('Could not check Studio. Your model choices are unchanged.'),
        );
    } finally {
      if (ticket === this.request) this.refreshing.set(false);
    }
  }

  readonly realtime = signal(false);
  readonly liveLimit = signal('5.00');
  readonly liveVoice = signal('fr_marie_neutral');
  readonly idle = signal(120);
  readonly concise = signal(true);
  readonly relaxed = signal(false);
  readonly memory = signal(false);
  readonly interruptions = signal(true);
  private loadLive(saved?: LiveSettings): void {
    this.realtime.set(!!saved);
    this.liveLimit.set(((saved?.limitCents ?? 500) / 100).toFixed(2));
    this.liveVoice.set(saved?.voice ?? 'fr_marie_neutral');
    this.idle.set(saved?.idleSeconds ?? 120);
    this.concise.set(saved?.concise ?? true);
    this.relaxed.set(saved?.relaxed ?? false);
    this.memory.set(saved?.memory ?? false);
    this.interruptions.set(saved?.interruptions ?? true);
  }
  readonly limit = signal('5.00');
  readonly key = signal('');
  readonly remove = signal(false);
  readonly vocabulary = signal('');
  readonly busy = signal<VoiceSection | 'loading' | null>(null);
  readonly notice = signal<VoiceSection | ''>('');
  readonly problem = signal('');
  readonly locked = computed(
    () => this.busy() !== null || this.voice.calling() || this.voice.phase() !== 'idle',
  );
  readonly usage = computed(() => {
    const view = this.saved();
    if (!view) return '';
    const usd = view.usedSeconds / (100 * voxtralSecondsPerCent);
    return (
      '$' +
      usd.toFixed(4) +
      ' of $' +
      (view.limitCents / 100).toFixed(2) +
      ' reserved · ' +
      view.month +
      ' UTC'
    );
  });
  readonly draft = computed(() => {
    const saved = this.saved();
    const limit = this.limit();
    if (!saved || !/^\d+(?:\.\d{1,2})?$/.test(limit)) return null;
    const provider = this.provider();
    const key = this.key().trim();
    if (provider === 'voxtral' && !key && (!saved.keySet || this.remove())) return null;
    const parsed = sttUpdateSchema.safeParse({
      ...(provider === 'voxtral'
        ? {
            models: { ...savedModels(saved), dictation: this.models().dictation },
            live: saved.live,
          }
        : {}),
      provider,
      limitCents: Math.round(Number(limit) * 100),
      vocabulary: [
        ...new Set(
          this.vocabulary()
            .split(/[,\n]/)
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ],
      ...(this.remove() ? { apiKey: null } : key && provider === 'voxtral' ? { apiKey: key } : {}),
    });
    return parsed.success ? parsed.data : null;
  });
  readonly dirty = computed(() => {
    const saved = this.saved(),
      draft = this.draft();
    return (
      saved &&
      draft &&
      (draft.apiKey !== undefined ||
        (draft.models && savedModels(saved).dictation !== draft.models.dictation) ||
        saved.provider !== draft.provider ||
        saved.limitCents !== draft.limitCents ||
        saved.vocabulary.join(',') !== draft.vocabulary.join(','))
    );
  });
  // The gateway replaces both sections in one write. Keep the other card's saved values.
  readonly callDraft = computed(() => {
    const saved = this.saved();
    if (saved?.provider !== 'voxtral') return null;
    const live = this.realtime();
    if (live && !/^\d+(?:\.\d{1,2})?$/.test(this.liveLimit())) return null;
    const parsed = sttUpdateSchema.safeParse({
      ...(live
        ? {
            live: {
              limitCents: Math.round(Number(this.liveLimit()) * 100),
              voice: this.liveVoice(),
              concise: this.concise(),
              idleSeconds: this.idle(),
              interruptions: this.interruptions(),
              ...(this.relaxed() ? { relaxed: true } : {}),
              ...(this.memory() ? { memory: true } : {}),
            },
          }
        : {}),
      provider: saved.provider,
      limitCents: saved.limitCents,
      vocabulary: saved.vocabulary,
      models: { ...this.models(), dictation: savedModels(saved).dictation },
    });
    return parsed.success ? parsed.data : null;
  });
  readonly callsDirty = computed(() => {
    const saved = this.saved();
    const draft = this.callDraft();
    if (!saved || !draft) return false;
    const models = savedModels(saved);
    return (
      JSON.stringify(saved.live) !== JSON.stringify(draft.live) ||
      models.realtime !== draft.models?.realtime ||
      models.speech !== draft.models?.speech
    );
  });

  private request = 0;
  constructor() {
    void this.voice.refresh();
    effect(() => {
      this.voice.serverId();
      untracked(() => {
        this.saved.set(null);
        this.key.set('');
        this.notice.set('');
        void this.sync();
      });
    });
  }
  choose(value: string): void {
    if (value !== 'qwen' && value !== 'voxtral' && value !== 'parakeet') return;
    this.provider.set(value);
    this.key.set('');
    this.remove.set(false);
    this.notice.set('');
  }
  async sync(save?: VoiceSection): Promise<void> {
    const update = save === 'calls' ? this.callDraft() : save ? this.draft() : null;
    if (save && (!update || this.locked())) return;
    const ticket = ++this.request;
    this.refreshing.set(false);
    if (!save || update?.apiKey !== undefined) {
      this.catalog.set(null);
      this.catalogStatus.set('');
    }
    this.busy.set(save ?? 'loading');
    this.problem.set('');
    this.notice.set('');
    try {
      const view = await this.voice.stt(update ?? undefined);
      if (ticket !== this.request) return;
      const previous = this.saved();
      this.saved.set(view);
      const models = savedModels(view);
      if (save !== 'calls') {
        this.choose(view.provider);
        this.vocabulary.set(view.vocabulary.join(', '));
        this.limit.set((view.limitCents / 100).toFixed(2));
        this.selectModel('dictation', models.dictation);
      }
      if (save !== 'recognition' || previous?.provider !== view.provider) {
        this.loadLive(view.live);
        this.selectModel('realtime', models.realtime);
        this.selectModel('speech', models.speech);
      }
      if (save) this.notice.set(save);
    } catch (error) {
      if (ticket === this.request)
        this.problem.set(
          error instanceof GatewayRequestError
            ? error.message
            : translate('Could not load or save voice settings.'),
        );
    } finally {
      if (ticket === this.request) this.busy.set(null);
    }
  }

  install(): void {
    void this.voice.install();
  }
}
