import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { tagLook } from '@/modules/bots/core/rules/card-tags';

/** A tag as a sigil lit in a slot of the stone, the way the eyes of a golem sit in its visor. */
@Component({
  selector: 'fauve-tag-sigil',
  template: `
    <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="look().sigil" /></svg>
    <span class="name">{{ look().label }}</span>
  `,
  styleUrl: './tag-sigil.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.--lit]': 'look().color',
    '[class.out]': 'out()',
    '[attr.title]': 'look().meaning',
  },
})
export class TagSigil {
  readonly tag = input.required<string>();
  /** Carved, with no light in it: a tag that could be put on, or that is filtered away. */
  readonly out = input(false);
  protected readonly look = computed(() => tagLook(this.tag()));
}
