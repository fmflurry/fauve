import { locale, translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  Injector,
  type OnInit,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  auraKinds,
  botNameMaxLength,
  companionMannerMaxLength,
  companionManners,
  crewTemplates,
  felineKinds,
  felineAppearance,
  felineLooks,
  type FelineKind,
  gazeKinds,
  mascotAppearance,
  mascotBodies,
  mascotShapes,
  paintSprout,
  sigilKinds,
  sproutKinds,
  stoneKinds,
  type Bot,
  type BotAppearance,
  type CompanionProfile,
  type Sculpt,
} from '@fauve/shared';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { sigilPaths } from '@/modules/bots/presentation/golem-stage/sigils';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import { CompanionPresets } from './companion-presets.component';
import { CompanionTones } from './companion-tones.component';
import {
  auraMarks,
  forgeNames,
  forgeSteps,
  gazePaths,
  lightRange,
  lights,
  mannerVoices,
  mossRange,
  mosses,
  randomLook,
  sculptOf,
  stoneFaces,
  tintRange,
  tints,
  type ForgeStep,
} from './forge-choices';

export type Forged = {
  readonly name: string;
  readonly manner: string | null;
  readonly botId: string | null;
  readonly crew: boolean;
};

/** The bench where the owner shapes their golem, beside the golem itself. */
@Component({
  selector: 'fauve-companion-forge',
  imports: [BotAvatar, CompanionTones, CompanionPresets],
  templateUrl: './companion-forge.component.html',
  styleUrls: [
    './companion-forge.component.css',
    './companion-forge.fields.css',
    './companion-forge.choices.css',
    './companion-forge.soul.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.--stone]': 'look().color',
    '[style.--eyes]': 'look().eyes',
  },
})
export class CompanionForge implements OnInit {
  protected readonly tr = translate;

  readonly look = input.required<BotAppearance>();
  /** The companion to change. Null makes one. */
  readonly golem = input<Bot | null>(null);
  readonly candidate = input<Bot | null>(null);
  readonly manner = input<string | null>(null);
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  readonly lookChange = output<BotAppearance>();
  readonly forged = output<Forged>();
  readonly closed = output<void>();
  /** The part of the golem the owner works on. */
  readonly worked = output<ForgeStep>();

  protected readonly steps = forgeSteps;
  protected readonly step = signal(0);
  protected readonly current = computed(() => forgeSteps[this.step()]?.id ?? 'body');
  /** A golem that exists can be saved from any step. A new one still needs its name. */
  protected readonly ready = computed(() => this.golem() !== null || this.current() === 'soul');
  protected readonly name = signal('');
  protected readonly words = signal('');
  protected readonly takeOver = signal(true);
  protected readonly crew = signal(false);
  protected readonly nameMax = botNameMaxLength;
  protected readonly wordsMax = companionMannerMaxLength;
  protected readonly sculpt = computed(() => sculptOf(this.look()));
  protected readonly heading = computed(() => {
    const golem = this.golem();
    return golem === null || this.current() === 'presets'
      ? forgeSteps[this.step()]?.asks
      : translate('Change {0}', golem.name);
  });
  protected readonly gazePath = computed(() => gazePaths[this.sculpt().gaze]);
  protected readonly profile = computed<CompanionProfile>(() => ({
    name: this.name().trim(),
    manner: this.words().trim() || null,
    appearance: this.look(),
  }));
  protected readonly unnamed = computed(() => this.profile().name === '');

  protected readonly cats = felineKinds.map((id) => ({
    id,
    label: translate(felineLooks[id].name),
  }));
  protected readonly speciesLabel = computed(
    () => this.cats.find((item) => item.id === this.look().species)?.label,
  );
  protected selectSpecies(species: FelineKind): void {
    const current = this.look();
    this.set({
      ...felineAppearance(species, current.sculpt),
      moss: current.moss,
      sprout: current.sprout,
    });
  }

  protected readonly shapes = mascotShapes.map((id) => ({
    id,
    label: title(id),
    path: mascotBodies[id].path,
  }));
  protected readonly crowns = computed(() =>
    sproutKinds.map((id) => ({
      id,
      label: title(id),
      parts: paintSprout(mascotAppearance('crown', { ...this.look(), sprout: id })),
    })),
  );
  protected readonly stones = stoneKinds.map((id) => ({
    id,
    label: title(id),
    face: stoneFaces[id],
  }));
  protected readonly gazes = gazeKinds.map((id) => ({
    id,
    label: title(id),
    path: gazePaths[id],
  }));
  protected readonly sigils = sigilKinds.map((id) => ({
    id,
    label: title(id),
    path: sigilPaths[id],
  }));
  protected readonly auras = auraKinds.map((id) => ({ id, label: title(id), ...auraMarks[id] }));
  protected readonly tints = tints;
  protected readonly mosses = mosses;
  protected readonly lights = lights;
  protected readonly tintRange = tintRange;
  protected readonly mossRange = mossRange;
  protected readonly lightRange = lightRange;
  protected readonly manners = companionManners;
  protected readonly voices = mannerVoices;
  protected readonly crewLooks = crewTemplates;
  protected readonly crewNames = new Intl.ListFormat(locale()).format(
    crewTemplates.map((template) => template.name),
  );
  protected readonly title = title;
  private readonly injector = inject(Injector);
  private readonly head = viewChild.required<ElementRef<HTMLElement>>('head');
  private readonly choices = viewChild.required<ElementRef<HTMLElement>>('choices');

  constructor() {
    this.announce();
  }

  ngOnInit(): void {
    this.name.set(this.golem()?.name ?? '');
    this.words.set(this.manner() ?? '');
  }

  protected go(step: number): void {
    this.step.set(step);
    this.worked.emit(this.current());
    this.choices().nativeElement.scrollTop = 0;
  }

  /** The heading asks the question of the step, so the focus goes there. */
  private announce(): void {
    afterNextRender(() => this.head().nativeElement.focus({ preventScroll: true }), {
      injector: this.injector,
    });
  }

  protected set(change: Partial<BotAppearance>): void {
    this.lookChange.emit({ ...this.look(), ...change });
  }

  protected carve(change: Partial<Sculpt>): void {
    this.set({ sculpt: { ...this.sculpt(), ...change } });
  }

  protected preview(profile: CompanionProfile): void {
    this.name.set(profile.name);
    this.words.set(profile.manner ?? '');
    this.lookChange.emit(profile.appearance);
  }

  protected surprise(): void {
    this.lookChange.emit(randomLook());
  }

  protected surpriseName(): void {
    const others = forgeNames.filter((name) => name !== this.name());
    this.name.set(others[Math.floor(Math.random() * others.length)] ?? 'Moss');
  }

  protected value(event: Event): string {
    return inputValue(event);
  }

  protected checked(event: Event): boolean {
    return event.target instanceof HTMLInputElement && event.target.checked;
  }

  protected next(event: Event): void {
    event.preventDefault();
    if (!this.ready()) {
      this.go(
        this.current() === 'presets'
          ? forgeSteps.findIndex((entry) => entry.id === 'soul')
          : this.step() + 1,
      );
      this.announce();
      return;
    }
    if (this.unnamed() || this.busy()) return;
    const golem = this.golem();
    this.forged.emit({
      name: this.profile().name,
      manner: this.profile().manner,
      botId: golem?.id ?? (this.takeOver() ? (this.candidate()?.id ?? null) : null),
      crew: golem === null && this.crew(),
    });
  }

  protected back(): void {
    if (this.step() === 0 || this.golem() !== null) {
      this.closed.emit();
      return;
    }
    this.go(this.step() - 1);
    this.announce();
  }
}

function title(id: string): string {
  return id.charAt(0).toUpperCase() + id.slice(1);
}
