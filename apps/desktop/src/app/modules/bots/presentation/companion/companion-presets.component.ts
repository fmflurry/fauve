import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  botNameMaxLength,
  companionManners,
  type CompanionPreset,
  type CompanionProfile,
} from '@fauve/shared';
import { finalize, type Observable } from 'rxjs';
import { CompanionUseCase } from '@/modules/bots/application/use-cases/companion.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { sameFeline } from '@fauve/shared';
import { sculptOf } from './forge-choices';

function matches(draft: CompanionProfile, preset: CompanionPreset): boolean {
  const a = draft.appearance;
  const b = preset.appearance;
  const left = sculptOf(a);
  const right = sculptOf(b);
  return (
    draft.name === preset.name &&
    draft.manner === preset.manner &&
    sameFeline(a, b) &&
    a.shape === b.shape &&
    a.sprout === b.sprout &&
    a.color === b.color &&
    a.moss === b.moss &&
    a.eyes === b.eyes &&
    left.stone === right.stone &&
    left.gaze === right.gaze &&
    left.sigil === right.sigil &&
    left.aura === right.aura
  );
}

@Component({
  selector: 'fauve-companion-presets',
  imports: [BotAvatar],
  templateUrl: './companion-presets.component.html',
  styleUrl: './companion-presets.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanionPresets {
  protected readonly tr = translate;

  private readonly port = inject(CompanionUseCase).port;
  readonly profile = input.required<CompanionProfile>();
  readonly picked = output<CompanionProfile>();

  protected readonly labelMax = botNameMaxLength;
  protected readonly value = inputValue;
  protected readonly label = signal('');
  protected readonly pending = signal<'load' | 'save' | 'delete' | null>(null);
  protected readonly busy = computed(() => this.pending() !== null);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly removing = signal<string | null>(null);
  protected readonly presets = signal<readonly CompanionPreset[] | null>(null);
  private readonly lastPicked = signal<string | null>(null);
  protected readonly selected = computed(() => {
    const saved = this.presets() ?? [];
    const picked = saved.find((preset) => preset.id === this.lastPicked());
    if (picked && matches(this.profile(), picked)) return picked.id;
    return saved.find((preset) => matches(this.profile(), preset))?.id;
  });
  protected readonly canSave = computed(
    () =>
      !this.busy() &&
      this.presets() !== null &&
      this.label().trim() !== '' &&
      this.profile().name !== '',
  );

  constructor() {
    this.load();
  }

  protected load(): void {
    this.request('load', this.port.presets());
  }

  protected manner(profile: CompanionProfile): string {
    return (
      companionManners.find((entry) => entry.text === profile.manner)?.name ??
      profile.manner ??
      translate('Default')
    );
  }

  protected save(event: Event): void {
    event.preventDefault();
    if (!this.canSave()) return;
    const label = this.label().trim();
    this.request('save', this.port.savePreset({ ...this.profile(), label }), () => {
      this.lastPicked.set(null);
      this.label.set('');
      this.notice.set(translate('Saved “') + label + '”.');
    });
  }

  protected preview(preset: CompanionPreset): void {
    this.notice.set('');
    this.removing.set(null);
    this.lastPicked.set(preset.id);
    this.picked.emit(preset);
  }

  protected remove(preset: CompanionPreset): void {
    this.removing.set(null);
    this.request('delete', this.port.deletePreset(preset.id), () =>
      this.notice.set(translate('Deleted “') + preset.label + '”.'),
    );
  }

  private request(
    action: 'load' | 'save' | 'delete',
    result: Observable<readonly CompanionPreset[]>,
    done?: () => void,
  ): void {
    if (this.busy()) return;
    this.pending.set(action);
    this.error.set('');
    this.notice.set('');
    result.pipe(finalize(() => this.pending.set(null))).subscribe({
      next: (presets) => {
        this.presets.set(presets);
        done?.();
      },
      error: (error: unknown) => {
        this.error.set(
          error instanceof GatewayRequestError && error.code === 'not_found'
            ? translate('Update your gateway to use presets.')
            : error instanceof Error
              ? error.message
              : translate('Presets are unavailable.'),
        );
      },
    });
  }
}
