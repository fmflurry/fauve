import { translate } from '@/core/i18n';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  felineAppearance,
  felineKinds,
  felineLooks,
  glowColors,
  mascotAppearance,
  mascotColors,
  mascotShapes,
  mossColors,
  sproutKinds,
  type BotAppearance,
} from '@fauve/shared';
import { GolemGaze } from '@/modules/bots/presentation/bot-avatar/golem-gaze.directive';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';

type Tab = 'shape' | 'sprout' | 'colors';
type ColorKey = 'color' | 'moss' | 'eyes';

const tabs: readonly { id: Tab; label: string }[] = [
  {
    id: 'shape',
    get label() {
      return translate('Shape');
    },
  },
  {
    id: 'sprout',
    get label() {
      return translate('Sprout');
    },
  },
  {
    id: 'colors',
    get label() {
      return translate('Colors');
    },
  },
];

const palettes: Record<ColorKey, readonly string[]> = {
  color: [...mascotColors, ...glowColors],
  moss: mossColors,
  eyes: glowColors,
};

function pick<T>(items: readonly T[]): T {
  const item = items[Math.floor(Math.random() * items.length)];
  if (item === undefined) {
    throw new Error(translate('empty palette'));
  }
  return item;
}

@Component({
  selector: 'fauve-style-creator',
  imports: [GolemGaze, BotAvatar],
  templateUrl: './style-creator.component.html',
  styleUrl: './style-creator.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'region',
    'aria-labelledby': 'style-creator-title',
    '(keydown.escape)': 'cancel()',
  },
})
export class StyleCreator {
  protected readonly tr = translate;

  readonly botId = input.required<string>();
  readonly appearance = input<BotAppearance | null>(null);
  readonly save = output<BotAppearance | null>();
  readonly closed = output<void>();

  readonly tabs = tabs;
  readonly tab = signal<Tab>('shape');
  private readonly stored = computed(() =>
    lookKey(mascotAppearance(this.botId(), this.appearance())),
  );
  readonly draft = linkedSignal<string, BotAppearance>({
    source: this.stored,
    computation: (stored) => JSON.parse(stored) as BotAppearance,
  });
  private readonly generated = computed(() => lookKey(mascotAppearance(this.botId())));
  readonly colorRows = computed(() => {
    const stored = JSON.parse(this.stored()) as BotAppearance;
    return (['color', 'moss', 'eyes'] as const).map((key) => {
      const palette = palettes[key];
      const swatches = palette.includes(stored[key]) ? palette : [stored[key], ...palette];
      return {
        key,
        label: { color: translate('Stone'), moss: translate('Moss'), eyes: translate('Eyes') }[key],
        swatches,
      };
    });
  });
  readonly speciesTiles = computed(() =>
    felineKinds.map((id) => {
      const current = this.draft();
      const look = {
        ...felineAppearance(id, current.sculpt),
        moss: current.moss,
        sprout: current.sprout,
      };
      return { id, label: translate(felineLooks[id].name), look };
    }),
  );
  readonly shapeTiles = computed(() =>
    mascotShapes.map((shape) => ({ shape, look: { ...this.draft(), shape, species: undefined } })),
  );
  readonly sproutTiles = computed(() =>
    sproutKinds.map((sprout) => ({
      sprout,
      look: { ...this.draft(), sprout, species: undefined },
    })),
  );

  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');

  constructor() {
    afterNextRender(() => this.title().nativeElement.focus());
  }

  set(change: Partial<BotAppearance>): void {
    this.draft.set({ ...this.draft(), ...change });
  }

  setColor(key: ColorKey, value: string): void {
    this.set({ [key]: value });
  }

  onTabKey(event: KeyboardEvent, index: number): void {
    const target = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (target === undefined) {
      return;
    }
    event.preventDefault();
    const next = tabs[(target + tabs.length) % tabs.length];
    if (next === undefined) {
      return;
    }
    this.tab.set(next.id);
    const list = (event.currentTarget as HTMLElement).parentElement;
    list?.querySelector<HTMLElement>(`#style-tab-${next.id}`)?.focus();
  }

  randomize(): void {
    this.set({
      shape: pick(mascotShapes),
      sprout: pick(sproutKinds),
      color: pick(palettes.color),
      moss: pick(palettes.moss),
      eyes: pick(palettes.eyes),
    });
  }

  reset(): void {
    this.draft.set(JSON.parse(this.generated()) as BotAppearance);
  }

  submit(): void {
    const draft = this.draft();
    this.save.emit(lookKey(draft) === this.generated() ? null : draft);
    this.closed.emit();
  }

  cancel(): void {
    this.closed.emit();
  }
}

/** The seed is left out: it comes from the golem, not from the owner. */
function lookKey({ shape, color, moss, eyes, sprout, sculpt, species }: BotAppearance): string {
  return JSON.stringify({ shape, color, moss, eyes, sprout, sculpt, species });
}
