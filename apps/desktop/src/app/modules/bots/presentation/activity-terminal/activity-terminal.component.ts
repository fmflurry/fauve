import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { TmuxInputPart } from '@fauve/shared';
import type { Subscription } from 'rxjs';
import { ActivityFacade } from '@/modules/bots/application/facades/activity.facade';
import { parseAnsi, runStyle, stripAnsi, type AnsiLine } from '@/modules/bots/core/rules/ansi';
import { atEnd, blankPane } from '@/modules/bots/core/rules/activity-view';
import {
  pastedParts,
  releasesFocus,
  tmuxKeyOf,
  typedParts,
} from '@/modules/bots/core/rules/tmux-keys';

type Shown = {
  readonly key: number;
  readonly runs: readonly { text: string; css: Record<string, string> }[];
};

@Component({
  selector: 'fauve-activity-terminal',
  templateUrl: './activity-terminal.component.html',
  styleUrl: './activity-terminal.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActivityTerminal {
  protected readonly tr = translate;

  private readonly facade = inject(ActivityFacade);
  private readonly screen = viewChild.required<ElementRef<HTMLElement>>('screen');
  private readonly input = viewChild<ElementRef<HTMLTextAreaElement>>('steerInput');

  readonly itemId = input.required<string>();
  readonly name = input('');
  readonly follow = input(true);
  readonly scrolledUp = output<void>();
  readonly atBottom = output<void>();
  readonly jumpLive = output<void>();
  readonly steering = input(false);
  readonly steerError = input<string | null>(null);
  readonly keys = output<readonly TmuxInputPart[]>();
  readonly release = output<void>();
  readonly focused = signal(false);

  readonly text = signal<string | null>(null);
  readonly ended = signal(false);
  readonly truncated = signal(false);
  readonly blank = computed(() => blankPane(this.text()));
  readonly failed = signal<string | null>(null);
  readonly lines = computed<Shown[]>(() => {
    const text = this.text();
    return text === null ? [] : parseAnsi(text).map((line, key) => ({ key, runs: shown(line) }));
  });
  readonly plain = computed(() => stripAnsi(this.text() ?? ''));

  private subscription: Subscription | null = null;
  private composing = false;
  private scrolling = false;

  constructor() {
    effect(() => {
      const id = this.itemId();
      untracked(() => this.open(id));
    });
    afterRenderEffect(() => {
      this.lines();
      if (this.follow()) {
        this.toEnd();
      }
    });
    afterRenderEffect(() => {
      if (this.steering()) {
        untracked(() => this.input()?.nativeElement.focus({ preventScroll: true }));
      }
    });
    inject(DestroyRef).onDestroy(() => this.subscription?.unsubscribe());
  }

  focusInput(): void {
    if (this.steering() && globalThis.getSelection?.()?.toString() === '') {
      this.input()?.nativeElement.focus({ preventScroll: true });
    }
  }

  onKey(event: KeyboardEvent): void {
    if (releasesFocus(event)) {
      event.preventDefault();
      this.release.emit();
      return;
    }
    if (this.composing || event.isComposing) {
      return;
    }
    const part = tmuxKeyOf(event);
    if (part !== null) {
      event.preventDefault();
      event.stopPropagation();
      this.keys.emit([part]);
    }
  }

  onInput(event: Event): void {
    if (this.composing) {
      return;
    }
    this.flushTyped(event.target as HTMLTextAreaElement);
  }

  onCompositionStart(): void {
    this.composing = true;
  }

  onCompositionEnd(event: CompositionEvent): void {
    this.composing = false;
    this.flushTyped(event.target as HTMLTextAreaElement);
  }

  onPaste(event: ClipboardEvent): void {
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const parts = pastedParts(text);
    if (parts.length > 0) {
      this.keys.emit(parts);
    }
  }

  private flushTyped(field: HTMLTextAreaElement): void {
    const typed = field.value;
    field.value = '';
    const parts = typedParts(typed);
    if (parts.length > 0) {
      this.keys.emit(parts);
    }
  }

  onScroll(): void {
    if (this.scrolling) {
      return;
    }
    const el = this.screen().nativeElement;
    if (atEnd(el.scrollTop, el.clientHeight, el.scrollHeight)) {
      this.atBottom.emit();
    } else if (this.follow()) {
      this.scrolledUp.emit();
    }
  }

  jump(): void {
    this.jumpLive.emit();
    this.toEnd();
  }

  private open(id: string): void {
    this.subscription?.unsubscribe();
    this.text.set(null);
    this.ended.set(false);
    this.failed.set(null);
    this.subscription = this.facade.live(id).subscribe({
      next: (frame) => {
        if (frame.type === 'ended') {
          this.ended.set(true);
          return;
        }
        this.text.set(frame.text);
        this.truncated.set(frame.truncated);
      },
      error: (error: unknown) =>
        this.failed.set(
          error instanceof Error ? error.message : translate('The live view stopped'),
        ),
    });
  }

  private toEnd(): void {
    const el = this.screen().nativeElement;
    this.scrolling = true;
    el.scrollTop = el.scrollHeight;
    requestAnimationFrame(() => (this.scrolling = false));
  }
}

function shown(line: AnsiLine): Shown['runs'] {
  return line.map((run) => ({ text: run.text, css: runStyle(run.style) }));
}
