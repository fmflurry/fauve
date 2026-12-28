import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { tagLook, type BoardTag } from '@/modules/bots/core/rules/card-tags';
import { TagSigil } from './tag-sigil.component';

/** The tags of a board. Pressing one leaves only its cards in the light. */
@Component({
  selector: 'fauve-tag-lights',
  imports: [TagSigil],
  template: `
    @for (light of lights(); track light.key) {
      <button
        type="button"
        class="tag-light"
        [attr.aria-pressed]="lit() === light.key"
        [attr.aria-label]="light.label + ', ' + light.count"
        [style.--lit]="light.color"
        (click)="picked.emit(lit() === light.key ? null : light.key)"
      >
        <fauve-tag-sigil [tag]="light.label" [out]="lit() !== null && lit() !== light.key" />
        <span class="count">{{ light.cards }}</span>
      </button>
    }
  `,
  styleUrl: './tag-lights.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'group', 'aria-label': 'Filter by tag' },
})
export class TagLights {
  readonly tags = input.required<readonly BoardTag[]>();
  /** The key of the tag that is lit alone. */
  readonly lit = input<string | null>(null);
  readonly picked = output<string | null>();
  protected readonly lights = computed(() =>
    this.tags().map(({ tag, cards }) => ({
      ...tagLook(tag),
      cards,
      count: cards === 1 ? '1 card' : `${cards} cards`,
    })),
  );
}
