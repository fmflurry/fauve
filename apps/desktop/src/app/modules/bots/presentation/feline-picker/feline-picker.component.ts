import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Combobox } from '../combobox/combobox.component';
import { translate, type Message } from '@/core/i18n';
import {
  felineAppearance,
  felineKinds,
  felineLooks,
  felineTraits,
  earKinds,
  coatKinds,
  ruffKinds,
  tailKinds,
  type BotAppearance,
  type FelineKind,
  type FelineTraits,
  type MascotShape,
} from '@fauve/shared';

type Trait = Exclude<keyof FelineTraits, 'accent'>;
const labels: { [K in Trait]: Record<FelineTraits[K], Message> } = {
  ears: {
    round: 'Round ears',
    pointed: 'Pointed ears',
    small: 'Small ears',
    tufted: 'Lynx tufts',
    plumed: 'Caracal plumes',
  },
  tail: { curved: 'Curled', bob: 'Bobtail', ringed: 'Ringed', bushy: 'Bushy', tassel: 'Lion tuft' },
  coat: {
    plain: 'Solid',
    spots: 'Spots',
    stripes: 'Stripes',
    rosettes: 'Rosettes',
    sunset: 'Sunset pixels',
    dappled: 'Dappled',
    graphite: 'Graphite',
    gold: 'Honey',
    mask: 'Mask',
  },
  ruff: { smooth: 'Smooth cheeks', tufts: 'Side tufts', fluffy: 'Fluffy', mane: 'Mane' },
};
export const shapeNames: Record<MascotShape, Message> = {
  round: 'Round',
  tall: 'Tall',
  wide: 'Wide',
  chunky: 'Chunky',
  peak: 'Peak',
  pebble: 'Pebble',
};

function field<K extends Trait>(key: K, title: Message, values: readonly FelineTraits[K][]) {
  return { key, title, options: values.map((id) => ({ id, label: labels[key][id] })) };
}
const fields = [
  field('ears', 'Ears', earKinds),
  field('tail', 'Tail', tailKinds),
  field('coat', 'Coat pattern', coatKinds),
  field('ruff', 'Cheeks', ruffKinds),
];

/** The built-in looks only replace appearance. A saved companion also has a name and a manner. */
@Component({
  selector: 'fauve-feline-picker',
  imports: [Combobox],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './feline-picker.component.html',
  styleUrls: ['./feline-picker.component.css', './feline-colors.css', './feline-forge.css'],
})
export class FelinePicker {
  readonly look = input.required<BotAppearance>();
  readonly controls = input(true);
  // Apply edits to the parent's latest value, even if several events arrive in one frame.
  readonly edited = output<(current: BotAppearance) => BotAppearance>();
  protected readonly tr = translate;
  readonly menuBoundary = input<HTMLElement>();
  protected readonly options = computed(() =>
    fields.map((field) => ({
      ...field,
      options: field.options.map(({ id, label }) => ({ id, label: translate(label) })),
    })),
  );
  protected readonly cats = felineKinds.map((id) => ({ id, label: felineLooks[id].name }));
  protected readonly traits = computed(() => felineTraits(this.look()));
  protected select(species: FelineKind): void {
    this.edited.emit(() => felineAppearance(species));
  }
  protected classic(): void {
    this.edited.emit((current) => ({ ...current, species: undefined, traits: undefined }));
  }
  protected edit(key: Trait, value: string | null): void {
    const option = fields
      .find((entry) => entry.key === key)
      ?.options.find((entry) => entry.id === value);
    if (option) this.patch({ [key]: option.id });
  }
  protected patch(change: Partial<FelineTraits>): void {
    this.edited.emit((current) => ({ ...current, traits: { ...current.traits, ...change } }));
  }
  protected readonly swatches = computed(
    () =>
      [
        { key: 'color', label: 'Fur', value: this.look().color },
        { key: 'accent', label: 'Paws', value: this.traits().accent },
        { key: 'eyes', label: 'Eyes', value: this.look().eyes },
        { key: 'moss', label: 'Moss', value: this.look().moss },
      ] as const,
  );

  protected color(key: 'eyes' | 'color' | 'moss' | 'accent', value: string): void {
    if (key === 'accent') return this.patch({ accent: value });
    this.edited.emit((current) => ({ ...current, [key]: value }));
  }
}
