import { translate } from '@/core/i18n';
import { BoardCoderWizard } from '@/modules/bots/presentation/board-settings-form/board-coder-wizard.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  boardContextMaxLength,
  azureProjectUrlSchema,
  boardDescriptionMaxLength,
  boardGolemsMax,
  boardNameMaxLength,
  boardScopes,
  projectColor,
  projectColors,
  type Board,
  type BoardScope,
  type BoardCoderDefaults,
  type ResolutionDefault,
  type Bot,
  type UpdateBoardRequest,
} from '@fauve/shared';
import {
  Combobox,
  type ComboOption,
} from '@/modules/bots/presentation/combobox/combobox.component';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';
import { inputValue } from '@/modules/bots/presentation/input-value';

@Component({
  selector: 'fauve-board-settings-form',
  imports: [ConfirmDialog, Combobox, BoardCoderWizard],
  templateUrl: './board-settings-form.component.html',
  styleUrl: './board-settings-form.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BoardSettingsForm {
  protected readonly tr = translate;

  readonly board = input.required<Board>();
  readonly golems = input<readonly Bot[]>([]);
  readonly saved = output<UpdateBoardRequest>();
  readonly deleted = output();

  protected readonly nameMaxLength = boardNameMaxLength;
  protected readonly descriptionMaxLength = boardDescriptionMaxLength;
  protected readonly contextMaxLength = boardContextMaxLength;
  protected readonly name = signal('');
  protected readonly description = signal('');
  protected readonly requirePrMerge = signal(true);
  protected readonly azureProjectUrl = signal<string | null>(null);
  protected readonly syncWorkItemStates = signal(true);
  protected readonly resolutionFields = signal<ResolutionDefault[]>([]);
  private fieldsEdited = false;

  protected editResolution(index: number, event: Event) {
    const value = inputValue(event);
    this.resolutionFields.update((fields) =>
      fields.map((row, i) => (i === index ? { ...row, value } : row)),
    );
    this.fieldsEdited = true;
    this.dirty.set(true);
  }
  protected readonly invalidProject = computed(
    () =>
      !!this.azureProjectUrl() && !azureProjectUrlSchema.safeParse(this.azureProjectUrl()).success,
  );
  private readonly autoRunEdit = signal<boolean | null>(null);
  protected readonly autoRun = computed(() => this.autoRunEdit() ?? this.board().autoRun);
  protected changeProject(url: string | null): void {
    this.azureProjectUrl.set(url);
    this.dirty.set(true);
  }
  protected onProject(event: Event): void {
    const input = inputValue(event)
      .trim()
      .replace(/\/_workitems\/edit\/\d+\/?(?:[?#].*)?$/i, '');
    this.changeProject(azureProjectUrlSchema.safeParse(input).data ?? (input || null));
  }
  protected readonly context = signal('');
  protected readonly defaultGolemId = signal<string | null>(null);
  protected readonly golemOptions = computed<readonly ComboOption[]>(() => [
    { id: null, label: translate('No default agent') },
    ...this.golems().map((golem) => ({ id: golem.id, label: golem.name })),
  ]);
  protected readonly scopes = boardScopes;
  protected readonly scopeLabels: Record<BoardScope, string> = {
    get personal() {
      return translate('Personal');
    },
    get work() {
      return translate('Work');
    },
  };
  protected readonly palette = projectColors;
  protected readonly golemsMax = boardGolemsMax;
  protected readonly scope = signal<BoardScope>('personal');
  protected readonly color = signal<string | null>(null);
  protected readonly shownColor = computed(() =>
    projectColor({ id: this.board().id, color: this.color() }),
  );
  protected readonly manualGolems = signal<readonly string[]>([]);
  protected readonly cardGolems = computed(
    () =>
      new Set(this.board().cards.flatMap((card) => (card.golemId === null ? [] : [card.golemId]))),
  );
  protected readonly configuring = signal(false);
  private readonly coderEdit = signal<BoardCoderDefaults | null | undefined>(undefined);
  protected readonly coderDefaults = computed(() =>
    this.coderEdit() === undefined
      ? (this.board().coderDefaults ?? null)
      : (this.coderEdit() ?? null),
  );
  protected setCoder(value: BoardCoderDefaults | null) {
    this.coderEdit.set(value);
    this.configuring.set(false);
    this.dirty.set(true);
  }
  protected readonly confirming = signal(false);
  private readonly dirty = signal(false);

  constructor() {
    let shown: string | null = null;
    effect(() => {
      const board = this.board();
      untracked(() => {
        if (board.id === shown && (this.dirty() || this.configuring())) {
          return;
        }
        shown = board.id;
        this.azureProjectUrl.set(board.azureProjectUrl ?? null);
        this.syncWorkItemStates.set(board.syncWorkItemStates !== false);
        const fields = [...(board.resolutionDefaults ?? [])];
        for (const { workItemSync } of board.cards) {
          if (!workItemSync || typeof workItemSync !== 'object') continue;
          const { type } = workItemSync;
          for (const field of workItemSync.fields) {
            if (!fields.some((row) => row.type === type && row.field === field))
              fields.push({ type, field, value: '' });
          }
        }
        this.resolutionFields.set(fields);
        this.fieldsEdited = false;
        this.coderEdit.set(undefined);
        this.configuring.set(false);
        this.name.set(board.name);
        this.description.set(board.description);
        this.context.set(board.context);
        this.requirePrMerge.set(board.requirePrMerge !== false);
        this.autoRunEdit.set(null);
        this.defaultGolemId.set(board.defaultGolemId);
        this.scope.set(board.scope);
        this.color.set(board.color);
        this.manualGolems.set(board.manualGolemIds);
      });
    });
  }

  protected onName(event: Event): void {
    this.name.set(inputValue(event));
    this.dirty.set(true);
  }

  protected onDescription(event: Event): void {
    this.description.set(inputValue(event));
    this.dirty.set(true);
  }

  protected toggleMerge(): void {
    this.requirePrMerge.update((value) => !value);
    this.dirty.set(true);
  }

  protected toggleWorkItemStates(): void {
    this.syncWorkItemStates.update((value) => !value);
    this.dirty.set(true);
  }

  protected toggleAutoRun(): void {
    const autoRun = !this.autoRun();
    this.autoRunEdit.set(autoRun === this.board().autoRun ? null : autoRun);
    this.dirty.set(true);
  }

  protected onContext(event: Event): void {
    this.context.set(inputValue(event));
    this.dirty.set(true);
  }

  protected onDefaultGolem(golemId: string | null): void {
    this.defaultGolemId.set(golemId);
    this.dirty.set(true);
  }

  protected onScope(scope: BoardScope): void {
    this.scope.set(scope);
    this.dirty.set(true);
  }

  protected onColor(color: string | null): void {
    this.color.set(color);
    this.dirty.set(true);
  }

  protected onColorInput(event: Event): void {
    this.onColor(inputValue(event));
  }

  protected toggleGolem(golemId: string): void {
    const current = this.manualGolems();
    if (current.includes(golemId)) {
      this.manualGolems.set(current.filter((id) => id !== golemId));
    } else if (current.length < boardGolemsMax) {
      this.manualGolems.set([...current, golemId]);
    }
    this.dirty.set(true);
  }

  protected save(event: Event): void {
    event.preventDefault();
    if (this.invalidProject() || this.name().trim().length === 0) {
      return;
    }
    this.dirty.set(false);
    const defaultGolemId = this.defaultGolemId();
    this.saved.emit({
      name: this.name(),
      ...(this.coderEdit() === undefined ? {} : { coderDefaults: this.coderDefaults() }),
      ...(this.azureProjectUrl() === (this.board().azureProjectUrl ?? null)
        ? {}
        : { azureProjectUrl: this.azureProjectUrl() }),
      ...(this.syncWorkItemStates() === (this.board().syncWorkItemStates !== false)
        ? {}
        : { syncWorkItemStates: this.syncWorkItemStates() }),
      ...(this.fieldsEdited && this.azureProjectUrl() === this.board().azureProjectUrl
        ? { resolutionDefaults: this.resolutionFields().filter((field) => field.value.trim()) }
        : {}),
      description: this.description(),
      context: this.context(),
      ...(this.requirePrMerge() === (this.board().requirePrMerge !== false)
        ? {}
        : { requirePrMerge: this.requirePrMerge() }),
      ...(this.autoRun() === this.board().autoRun ? {} : { autoRun: this.autoRun() }),
      ...(defaultGolemId === this.board().defaultGolemId ? {} : { defaultGolemId }),
      ...(this.scope() === this.board().scope ? {} : { scope: this.scope() }),
      ...(this.color() === this.board().color ? {} : { color: this.color() }),
      ...(sameList(this.manualGolems(), this.board().manualGolemIds)
        ? {}
        : { golemIds: [...this.manualGolems()] }),
    });
  }
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
