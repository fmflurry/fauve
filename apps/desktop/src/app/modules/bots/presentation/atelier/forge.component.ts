import { HarnessLogo } from '../harness-logo.directive';
import { translate } from '@/core/i18n';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  botNameMaxLength,
  botDescriptionMaxLength,
  defaultGolemCapabilities,
  golemCapabilities,
  golemCapabilityLabels,
  golemCapabilityHints,
  type BotAppearance,
  type GolemCapability,
} from '@fauve/shared';
import { BotsFacade } from '../../application/facades/bots.facade';
import { GolemGaze } from '@/modules/bots/presentation/bot-avatar/golem-gaze.directive';
import { BotAvatar } from '../bot-avatar/bot-avatar.component';
import { ToolKeys } from './tool-keys.component';

const finishes: Record<string, BotAppearance> = {
  Copper: { color: '#b47752', eyes: '#ffbd61', moss: '#93bd55', shape: 'round', sprout: 'leaf' },
  Jade: { color: '#48978c', eyes: '#6fffdc', moss: '#93bd55', shape: 'wide', sprout: 'clover' },
  Amethyst: {
    color: '#9176bd',
    eyes: '#e6abff',
    moss: '#93bd55',
    shape: 'peak',
    sprout: 'crystal',
  },
  Cobalt: {
    color: '#557fbb',
    eyes: '#7adeff',
    moss: '#93bd55',
    shape: 'chunky',
    sprout: 'mushroom',
  },
};
@Component({
  selector: 'fauve-forge',
  imports: [HarnessLogo, GolemGaze, BotAvatar, ToolKeys],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './forge.component.html',
  styleUrl: './forge.component.css',
})
export class Forge {
  protected readonly tr = translate;

  private readonly bots = inject(BotsFacade);
  private readonly destroy = inject(DestroyRef);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly close = output<void>();
  readonly nameMax = botNameMaxLength;
  readonly descriptionMax = botDescriptionMaxLength;
  readonly name = signal('');
  readonly role = signal('');
  readonly agent = signal('');
  readonly agents = computed(() => this.bots.agents().filter((a) => a.installed));
  readonly finishes = Object.entries(finishes);
  readonly finish = signal(this.finishes[0]!);
  readonly tools = golemCapabilities;
  readonly labels = golemCapabilityLabels;
  readonly hints = golemCapabilityHints;
  readonly keys = signal<readonly GolemCapability[]>(defaultGolemCapabilities);
  readonly busy = signal(false);
  readonly born = signal(false);
  readonly partial = signal(false);
  readonly error = signal('');
  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }
  toggle(tool: GolemCapability) {
    this.keys.update((keys) =>
      keys.includes(tool) ? keys.filter((k) => k !== tool) : [...keys, tool],
    );
  }
  create() {
    const name = this.name().trim();
    if (!name || this.busy() || this.partial() || this.born()) return;
    this.busy.set(true);
    this.error.set('');
    const agent = this.agent();
    this.bots.createFromTemplate(
      name,
      this.role().trim() || undefined,
      { appearance: this.finish()[1], ...(agent ? { agent } : {}), capabilities: [...this.keys()] },
      (error, created) => {
        if (this.destroy.destroyed) return;
        this.busy.set(false);
        if (error !== null) {
          this.partial.set(!!created);
          this.error.set(
            created
              ? translate('Agent created. Check its appearance, provider and tools in Settings. ') +
                  error
              : error,
          );
          return;
        }
        this.born.set(true);
        if (window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
          const id = setTimeout(() => this.close.emit(), 1100);
          this.destroy.onDestroy(() => clearTimeout(id));
        } else this.close.emit();
      },
    );
  }
}
