import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { cardTagMaxLength, cardTagsMax } from '@fauve/shared';
import {
  addTag,
  calledTags,
  hasTag,
  tagChoices,
  tagLook,
  tagsFull,
  withoutTag,
} from '@/modules/bots/core/rules/card-tags';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { TagSigil } from './tag-sigil.component';

let nextId = 0;

/** The sigils a card can carry. The owner lights the ones that apply, or types a new one. */
@Component({
  selector: 'fauve-tag-tray',
  imports: [TagSigil],
  templateUrl: './tag-tray.component.html',
  styleUrl: './tag-tray.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TagTray {
  protected readonly tr = translate;

  protected readonly id = `tag-tray-${++nextId}`;
  readonly tags = input.required<readonly string[]>();
  /** The tags already used on the board. */
  readonly onBoard = input<readonly string[]>([]);
  readonly disabled = input(false);
  /** Says what each known tag means, where there is room for it. */
  readonly explained = input(false);
  readonly changed = output<readonly string[]>();

  protected readonly maxLength = cardTagMaxLength;
  protected readonly typed = signal('');
  protected readonly problem = signal<string | null>(null);
  protected readonly full = computed(() => tagsFull(this.tags()));
  protected readonly note = computed(() => {
    const lit = this.tags().length;
    return this.full()
      ? translate('{0} of {1}, put one out to light another', lit, cardTagsMax)
      : lit === 0
        ? translate('Up to {0} tags', cardTagsMax)
        : `${lit} of ${cardTagsMax}`;
  });
  /** A tag keeps its place once shown, lit or out, for a second press to fall on the same one. */
  private readonly offered = linkedSignal<readonly string[], readonly string[]>({
    source: () => tagChoices(this.tags(), this.onBoard()),
    computation: (now, previous) => {
      const shown = previous?.value ?? [];
      return [...shown, ...now.filter((tag) => !hasTag(shown, tag))];
    },
  });
  protected readonly choices = computed(() =>
    calledTags(this.offered(), this.typed()).map((tag) => ({
      ...tagLook(tag),
      on: hasTag(this.tags(), tag),
      isNew: !hasTag(this.offered(), tag),
    })),
  );
  /** The choice that Enter takes. Nothing until the owner types or uses the arrow keys. */
  protected readonly at = signal(-1);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  focus(): void {
    this.field()?.nativeElement.focus();
  }

  /** Lights the tag still being typed, for an owner who goes straight to Save. */
  addTyped(): boolean {
    const choice = this.choices()[this.at()];
    return (
      this.typed().trim() === '' || choice === undefined || choice.on || this.add(choice.label)
    );
  }

  protected toggle(tag: string): void {
    if (hasTag(this.tags(), tag)) {
      this.clear();
      this.changed.emit(withoutTag(this.tags(), tag));
    } else {
      this.add(tag);
    }
  }

  protected onType(event: Event): void {
    this.typed.set(inputValue(event));
    this.problem.set(null);
    this.at.set(this.typed().trim() === '' ? -1 : 0);
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.isComposing) {
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const choice = this.choices()[this.at()];
      if (choice === undefined) {
        return;
      }
      // Typing a name only ever lights the tag. It takes the arrow keys, or a press, to put it out.
      if (this.typed().trim() === '') {
        this.toggle(choice.label);
      } else {
        this.add(choice.label);
      }
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const count = this.choices().length;
      const next = event.key === 'ArrowDown' ? this.at() + 1 : Math.max(this.at(), 0) - 1 + count;
      this.at.set(next % count);
      document.getElementById(this.optionId(this.at()))?.scrollIntoView?.({ block: 'nearest' });
    } else if (event.key === 'Escape' && this.typed() !== '') {
      event.stopPropagation();
      this.clear();
    }
  }

  protected optionId(index: number): string {
    return `${this.id}-${index}`;
  }

  private add(tag: string): boolean {
    const added = addTag(this.tags(), tag, this.offered());
    if (added.tags === null) {
      this.problem.set(added.problem);
      return false;
    }
    this.clear();
    this.changed.emit(added.tags);
    return true;
  }

  private clear(): void {
    if (this.typed() !== '') {
      this.typed.set('');
      this.at.set(-1);
      // Keys faster than a render never reached the binding, which then sees nothing to empty.
      const field = this.field()?.nativeElement;
      if (field !== undefined) {
        field.value = '';
      }
    }
    this.problem.set(null);
  }
}
