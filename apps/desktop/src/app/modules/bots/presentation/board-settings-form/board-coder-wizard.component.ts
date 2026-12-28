import { HarnessLogo } from '../harness-logo.directive';
import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  effect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  boardCoderDefaults,
  type BoardCoderDefaults,
  type Bot,
  type CoderSnapshot,
} from '@fauve/shared';
import { CoderSettings } from '../coder-settings/coder-settings.component';

type Destination = CoderSnapshot['targets'][number];

@Component({
  selector: 'fauve-board-coder-wizard',
  imports: [HarnessLogo, FormsModule, CoderSettings],
  templateUrl: './board-coder-wizard.component.html',
  styleUrl: './board-coder-wizard.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BoardCoderWizard {
  protected readonly tr = translate;

  readonly name = input.required<string>();
  readonly initial = input<BoardCoderDefaults | null>();
  readonly golems = input<readonly Bot[]>([]);
  readonly saving = input(false);
  readonly error = input<string | null>(null);
  readonly closed = output();
  readonly applied = output<BoardCoderDefaults | null>();
  readonly assignee = signal('');
  readonly autoRun = signal(false);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected readonly settings = viewChild(CoderSettings);
  protected readonly data = computed(() => this.settings()?.data());
  protected readonly enabled = signal(false);
  protected readonly choice = signal<BoardCoderDefaults | null>(null);
  protected readonly destination = computed(() =>
    this.data()?.targets.find(
      (t) => t.binding === this.choice()?.binding && t.id === this.choice()?.target,
    ),
  );
  protected readonly machine = computed(() => this.machineFor(this.destination()));
  protected readonly agent = computed(() =>
    this.machine()?.agents.find((a) => a.id === this.destination()?.agent),
  );
  protected readonly coders = computed(() => this.golems().filter((g) => g.templateId === 'coder'));
  protected readonly levels = signal<string[]>([]);
  protected readonly loading = signal(false);
  private shipPickedHarness = false;
  private readonly probe = computed(
    () => {
      const t = this.destination();
      if (!t || !this.usable(t) || !this.agent()?.models.length) return null;
      return { id: t.id, model: this.choice()?.model ?? '' };
    },
    { equal: (a, b) => a?.id === b?.id && a?.model === b?.model },
  );
  constructor() {
    effect((cleanup) => {
      const editor = this.settings();
      const request = this.probe();
      this.levels.set([]);
      this.loading.set(!!request);
      if (!editor || !request) return;
      const { id, model } = request;
      let active = true;
      cleanup(() => {
        active = false;
      });
      void editor
        .efforts(id, model)
        .catch(() => [])
        .then((levels) => {
          if (active) {
            this.levels.set(levels);
            this.loading.set(false);
          }
        });
    });
  }
  protected readonly invalidEffort = computed(() => {
    const effort = this.choice()?.effort ?? this.destination()?.effort;
    return !!effort && this.levels().length > 0 && !this.levels().includes(effort);
  });
  protected readonly valid = computed(() => {
    const t = this.destination();
    return (
      !this.enabled() ||
      (!!t &&
        this.usable(t) &&
        !this.loading() &&
        !this.invalidEffort() &&
        !this.settings()?.draft() &&
        !this.settings()?.saving() &&
        boardCoderDefaults.safeParse(this.choice()).success)
    );
  });

  ngOnInit() {
    const value = this.initial() ?? null;
    this.enabled.set(!!value);
    this.choice.set(value);
  }
  ngAfterViewInit() {
    const dialog = this.dialog().nativeElement;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
  }
  protected machineFor(t?: Destination) {
    return this.data()?.machines.find((m) => m.id === t?.machineId);
  }
  protected usable(t: Destination) {
    const m = this.machineFor(t);
    return !!(
      t.binding &&
      t.available &&
      m?.online &&
      (m.location !== 'client' || m.boardReady) &&
      m.agents.some((a) => a.id === t.agent)
    );
  }
  protected choose(id: string) {
    const t = this.data()?.targets.find((t) => t.id === id);
    this.choice.set(t?.binding ? { target: t.id, binding: t.binding } : null);
  }
  protected patch(patch: Partial<BoardCoderDefaults>) {
    if ('useHarness' in patch) this.shipPickedHarness = false;
    this.choice.update((c) => (c ? { ...c, ...patch } : null));
  }
  protected ship(on: boolean) {
    const pick = on && this.choice()?.useHarness === undefined && !!this.data()?.harness;
    const harness = pick || (this.shipPickedHarness ? undefined : this.choice()?.useHarness);
    this.patch({ ship: on || undefined, useHarness: harness });
    this.shipPickedHarness = pick;
  }
  protected submit() {
    if (!this.valid() || this.saving()) return;
    this.applied.emit(this.enabled() ? this.choice() : null);
  }
}
