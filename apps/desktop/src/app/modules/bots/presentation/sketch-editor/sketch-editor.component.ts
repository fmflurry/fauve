import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { BoardSummary, CreateSketchRequest, Sketch } from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SketchesFacade } from '@/modules/bots/application/facades/sketches.facade';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import type { SketchView } from '@/modules/bots/core/rules/sketch-view';
import {
  SketchDialog,
  type SketchCardChoice,
  type SketchSend,
} from '@/modules/bots/presentation/sketch-dialog/sketch-dialog.component';

@Component({
  selector: 'fauve-sketch-editor',
  imports: [SketchDialog],
  template: `
    @if (opened()) {
      <fauve-sketch-dialog
        [sketch]="shown()"
        [startView]="view()"
        [backdropUrl]="backdropUrl()"
        [boards]="boards()"
        [cards]="cards()"
        [golems]="golems()"
        [startBoardId]="boardId()"
        [startCardId]="cardId()"
        [busy]="busy()"
        [problem]="problem()"
        [starting]="starting()"
        [savedStamp]="savedStamp()"
        (closed)="done.emit(null)"
        (saved)="save($event, null)"
        (sent)="save($event.draft, $event.send)"
        (mermaid)="toMermaid($event)"
        (removed)="remove()"
        (boardPicked)="readCards($event)"
      />
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SketchEditor {
  private readonly facade = inject(SketchesFacade);
  private readonly boardsUseCase = inject(BoardsUseCase);
  private readonly bots = inject(BotsFacade);
  private readonly destroyRef = inject(DestroyRef);

  readonly sketchId = input<string | null>(null);
  readonly boardId = input<string | null>(null);
  readonly cardId = input<string | null>(null);
  readonly view = input<SketchView>('sketch');
  readonly done = output<string | null>();

  protected readonly sketch = signal<Sketch | null>(null);
  protected readonly boards = signal<readonly BoardSummary[]>([]);
  protected readonly cards = signal<readonly SketchCardChoice[]>([]);
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly starting = signal(false);
  protected readonly savedStamp = signal(0);
  private readonly loaded = signal(false);
  protected readonly shown = computed<Sketch | null>(() => {
    const sketch = this.sketch();
    if (sketch === null) {
      return null;
    }
    const live = this.facade.sketches().find((entry) => entry.id === sketch.id);
    if (live === undefined || live.updatedAt < sketch.updatedAt) {
      return sketch;
    }
    return {
      ...sketch,
      mode: live.mode,
      golemId: live.golemId,
      diagram: live.diagram,
      diagramStatus: live.diagramStatus,
      diagramError: live.diagramError,
    };
  });
  protected readonly golems = computed(() => this.bots.bots());
  private readonly backdrop = computed<string | null | undefined>(() => {
    const id = this.sketch()?.baseScreenshotId ?? null;
    if (id === null) {
      return null;
    }
    const url = this.facade.pictures()[id];
    return url === undefined ? undefined : url.length > 0 ? url : null;
  });
  protected readonly backdropUrl = computed(() => this.backdrop() ?? null);
  protected readonly opened = computed(() => this.loaded() && this.backdrop() !== undefined);
  private cardReads = 0;

  constructor() {
    if (this.bots.bots().length === 0) {
      this.bots.loadBots();
    }
    this.facade.ensure();
    this.boardsUseCase
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (boards) => this.boards.set(boards),
        error: () => undefined,
      });
    effect(() => {
      const id = this.sketchId();
      untracked(() => this.read(id));
    });
  }

  private read(sketchId: string | null): void {
    this.loaded.set(false);
    this.problem.set(null);
    if (sketchId === null) {
      this.sketch.set(null);
      this.loaded.set(true);
      return;
    }
    this.facade.read(
      sketchId,
      (sketch) => {
        this.sketch.set(sketch);
        this.facade.wantPictures([sketch.baseScreenshotId]);
        this.loaded.set(true);
      },
      (message) => this.done.emit(message),
    );
  }

  protected readCards(boardId: string | null): void {
    const read = ++this.cardReads;
    this.cards.set([]);
    if (boardId === null) {
      return;
    }
    this.boardsUseCase
      .get(boardId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (board) => {
          if (read === this.cardReads) {
            this.cards.set(board.cards.map((card) => ({ id: card.id, title: card.title })));
          }
        },
        error: () => undefined,
      });
  }

  protected save(draft: CreateSketchRequest, send: SketchSend | null): void {
    this.busy.set(true);
    this.problem.set(null);
    this.facade.save(
      this.sketch()?.id ?? null,
      draft,
      (saved) => {
        if (send === null) {
          this.done.emit(`${saved.title} saved`);
          return;
        }
        this.facade.send(
          saved.id,
          {
            golemId: send.golemId,
            mode: send.mode,
            ...(send.note.length > 0 ? { note: send.note } : {}),
          },
          () => {
            const name =
              this.golems().find((golem) => golem.id === send.golemId)?.name ??
              translate('the agent');
            this.done.emit(
              translate(
                "{0} sent to {1}. Its answer lands in {2}'s chat.",
                saved.title,
                name,
                name,
              ),
            );
          },
          (message) => {
            this.sketch.set(saved);
            this.busy.set(false);
            this.problem.set(message);
          },
        );
      },
      (message) => {
        this.busy.set(false);
        this.problem.set(message);
      },
    );
  }

  protected toMermaid(draft: CreateSketchRequest): void {
    if (this.starting()) {
      return;
    }
    this.busy.set(true);
    this.starting.set(true);
    this.problem.set(null);
    this.facade.save(
      this.sketch()?.id ?? null,
      draft,
      (saved) => {
        this.sketch.set(saved);
        this.busy.set(false);
        this.savedStamp.update((stamp) => stamp + 1);
        this.facade.drawDiagram(
          saved.id,
          (pending) => {
            this.sketch.set(pending);
            this.starting.set(false);
          },
          (message) => {
            this.starting.set(false);
            this.problem.set(message);
          },
        );
      },
      (message) => {
        this.busy.set(false);
        this.starting.set(false);
        this.problem.set(message);
      },
    );
  }

  protected remove(): void {
    const sketch = this.sketch();
    if (sketch === null) {
      return;
    }
    this.busy.set(true);
    this.facade.remove(
      sketch.id,
      () => this.done.emit(`${sketch.title} deleted`),
      (message) => {
        this.busy.set(false);
        this.problem.set(message);
      },
    );
  }
}
