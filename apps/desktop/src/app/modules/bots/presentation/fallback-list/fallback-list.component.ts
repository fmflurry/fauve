import { HarnessLogo } from '../harness-logo.directive';
import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  untracked,
} from '@angular/core';
import { providerFallbacksMax, type ProviderFallbackEntry } from '@fauve/shared';
import { FallbackChoicesFacade } from '@/modules/bots/application/facades/fallback-choices.facade';
import {
  addedEntry,
  changedEntry,
  movedEntry,
  removedEntry,
} from '@/modules/bots/core/rules/fallback-list';

type Option = { readonly id: string; readonly label: string };

type Row = {
  readonly index: number;
  readonly entry: ProviderFallbackEntry;
  readonly agents: readonly Option[];
  readonly models: readonly Option[];
  readonly efforts: readonly Option[];
  readonly note: string | null;
};

@Component({
  imports: [HarnessLogo],
  selector: 'fauve-fallback-list',
  templateUrl: './fallback-list.component.html',
  styleUrl: './fallback-list.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FallbackListEditor {
  protected readonly tr = translate;

  private readonly choices = inject(FallbackChoicesFacade);

  readonly entries = input.required<readonly ProviderFallbackEntry[]>();
  readonly disabled = input(false);
  readonly changed = output<ProviderFallbackEntry[]>();

  readonly max = providerFallbacksMax;
  private readonly agentIds = computed(() => this.choices.agents().map((agent) => agent.id));
  readonly canAdd = computed(
    () => !this.disabled() && this.agentIds().length > 0 && this.entries().length < this.max,
  );

  readonly rows = computed<Row[]>(() => {
    const installed = this.choices.agents();
    return this.entries().map((entry, index) => {
      const known = installed.find((agent) => agent.id === entry.agent);
      const agents: Option[] = [
        ...installed.map((agent) => ({ id: agent.id, label: agent.label })),
        ...(known === undefined
          ? [{ id: entry.agent, label: translate('{0} (not installed)', entry.agent) }]
          : []),
      ];
      const list = this.choices.list(entry.agent, null);
      const forModel = this.choices.list(entry.agent, entry.model);
      const listed = list !== null && list !== 'error' ? list.models : [];
      const models: Option[] = [
        ...listed.map((model) => ({ id: model.id, label: model.label })),
        ...(entry.model !== null && !listed.some((model) => model.id === entry.model)
          ? [{ id: entry.model, label: entry.model }]
          : []),
      ];
      const offered = forModel !== null && forModel !== 'error' ? forModel.efforts : [];
      const efforts: Option[] = [
        ...offered.map((effort) => ({ id: effort.id, label: effort.label })),
        ...(entry.effort !== null && !offered.some((effort) => effort.id === entry.effort)
          ? [{ id: entry.effort, label: entry.effort }]
          : []),
      ];
      const note =
        known === undefined
          ? translate('Not installed on the host: skipped')
          : list === 'error'
            ? translate('Its models could not be read')
            : null;
      return { index, entry, agents, models, efforts, note };
    });
  });

  constructor() {
    this.choices.load();
    effect(() => {
      const entries = this.entries();
      untracked(() => {
        for (const entry of entries) {
          this.choices.want(entry.agent, null);
          if (entry.model !== null) {
            this.choices.want(entry.agent, entry.model);
          }
        }
      });
    });
  }

  onAgent(index: number, event: Event): void {
    const entry = this.entries()[index];
    this.emit(
      changedEntry(this.entries(), index, { agent: picked(event, entry?.agent ?? null) ?? '' }),
    );
  }

  onModel(index: number, event: Event): void {
    const entry = this.entries()[index];
    this.emit(changedEntry(this.entries(), index, { model: picked(event, entry?.model ?? null) }));
  }

  onEffort(index: number, event: Event): void {
    const entry = this.entries()[index];
    this.emit(
      changedEntry(this.entries(), index, { effort: picked(event, entry?.effort ?? null) }),
    );
  }

  move(index: number, by: -1 | 1): void {
    this.emit(movedEntry(this.entries(), index, by));
  }

  remove(index: number): void {
    this.emit(removedEntry(this.entries(), index));
  }

  add(): void {
    this.emit(addedEntry(this.entries(), this.agentIds()));
  }

  private emit(list: ProviderFallbackEntry[]): void {
    if (!this.disabled()) {
      this.changed.emit(list);
    }
  }
}

function picked(event: Event, stored: string | null): string | null {
  const select = event.target instanceof HTMLSelectElement ? event.target : null;
  const value = select?.value ?? '';
  if (select !== null) {
    select.value = stored ?? '';
  }
  return value === '' ? null : value;
}
