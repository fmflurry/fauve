import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { BoardCard } from '@fauve/shared';
import { closeOnBack } from '@/core/screen-history';
import { beside, type Box } from '@/modules/bots/core/rules/beside';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { TagTray } from './tag-tray.component';

const focusable = 'button:not(:disabled), input:not(:disabled)';
let nextId = 0;

type Place = { readonly left: number; readonly top: number };

function same<T extends object>(left: T | null, right: T | null): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Tags a card on the board itself. The page goes dark but for the stone, so the owner sees it take
 * each light as it is picked. Stands beside the stone, or comes up from below on a phone.
 */
@Component({
  selector: 'fauve-tag-picker',
  imports: [TagTray],
  templateUrl: './tag-picker.component.html',
  styleUrl: './tag-picker.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TagPicker {
  protected readonly tr = translate;

  /** Safari leaves the body active when a button is tapped, which is no opener to go back to. */
  private readonly returnFocus =
    document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null;
  protected readonly phone = inject(SidebarState).phone;

  protected readonly id = `tag-picker-${++nextId}`;
  readonly card = input.required<BoardCard>();
  /** The stone of the card, while the board shows it. */
  readonly stone = input<HTMLElement | null>(null);
  readonly onBoard = input<readonly string[]>([]);
  /** What went wrong on the board, which hides its own error line while this is open. */
  readonly problem = input<string | null>(null);
  readonly changed = output<readonly string[]>();
  readonly closed = output();

  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private readonly tray = viewChild.required(TagTray);
  protected readonly lit = signal<Box | null>(null, { equal: same });
  protected readonly place = signal<Place | null>(null, { equal: same });
  /** The panel keeps its first height, for its field not to move as the list gets shorter. */
  protected readonly floor = signal(0);
  protected readonly shown = signal(false);
  private frame = 0;
  private cleared = '';

  constructor() {
    closeOnBack(() => this.close());
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.frame));
    afterNextRender(() => {
      const panel = this.panel().nativeElement;
      this.floor.set(panel.offsetHeight);
      this.follow();
      this.shown.set(true);
      if (this.phone()) {
        panel.focus();
      } else {
        this.tray().focus();
      }
    });
  }

  protected onChanged(tags: readonly string[]): void {
    this.changed.emit(tags);
    if (this.phone()) {
      // Puts the keyboard away, for the stone to be seen.
      this.panel().nativeElement.focus({ preventScroll: true });
    }
  }

  protected done(): void {
    if (this.tray().addTyped()) {
      this.close();
    }
  }

  protected close(): void {
    this.closed.emit();
    [this.returnFocus, this.stone()].find((element) => element?.isConnected)?.focus();
  }

  protected onEscape(event: Event): void {
    event.stopPropagation();
    this.close();
  }

  protected trap(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Tab') {
      return;
    }
    const stops = [...this.panel().nativeElement.querySelectorAll<HTMLElement>(focusable)];
    const at = stops.findIndex((stop) => stop === document.activeElement);
    const end = event.shiftKey ? 0 : stops.length - 1;
    if (at === -1 || at === end) {
      event.preventDefault();
      stops.at(event.shiftKey ? -1 : 0)?.focus();
    }
  }

  /** Read again each frame: a first tag makes the stone taller, and the board moves on its own. */
  private follow(): void {
    const stone = this.stone();
    const { offsetWidth: width, offsetHeight: height, offsetTop } = this.panel().nativeElement;
    if (stone === null) {
      this.lit.set(null);
    } else {
      if (this.phone()) {
        this.clear(stone, offsetTop);
      }
      const { left, top, right, bottom } = stone.getBoundingClientRect();
      const box = { left, top, right, bottom };
      this.lit.set(box);
      this.place.set(
        this.phone()
          ? null
          : beside(box, { width, height }, { width: innerWidth, height: innerHeight }),
      );
    }
    this.frame = requestAnimationFrame(() => this.follow());
  }

  /** Brings the stone out from under the sheet, once for each height of the two. */
  private clear(stone: HTMLElement, sheetTop: number): void {
    const heights = `${sheetTop} ${stone.offsetHeight}`;
    if (heights !== this.cleared && stone.getBoundingClientRect().bottom > sheetTop) {
      stone.scrollIntoView?.({ block: 'start' });
    }
    this.cleared = heights;
  }
}
