import { translate } from '@/core/i18n';
import { PluginCalendarView } from './plugin-calendar.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
  linkedSignal,
  ElementRef,
  viewChild,
  afterRenderEffect,
  output,
} from '@angular/core';
import { PluginRecord, displayPluginValue } from './plugin-record.component';
import { accentColors } from './plugin-appearance';
import {
  defaultRecordsTemplate,
  pluginValuesError,
  type RecordsTemplate,
  type UserPlugin,
  type PluginValues,
} from '@fauve/shared';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';

@Component({
  selector: 'fauve-plugin-panel',
  styleUrls: ['./user-plugins.css', './plugin-panel.component.css', '../places/plugin-stone.css'],
  host: {
    '[style.--accent]': 'accent()',
    '[attr.data-density]': 'template().density',
    '[class.large]': "template().textSize === 'large'",
  },
  imports: [PluginRecord, PluginCalendarView],
  templateUrl: './plugin-panel.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginPanel {
  protected readonly tr = translate;

  readonly plugins = inject(UserPluginsFacade);
  readonly plugin = input.required<UserPlugin>();
  readonly preview = input<RecordsTemplate>();
  readonly template = computed(
    () =>
      this.preview() ?? this.plugin().template ?? defaultRecordsTemplate(this.plugin().manifest),
  );
  readonly accent = computed(() => accentColors[this.template().accent]);
  readonly fields = computed(() =>
    this.template().fields.map((key) => this.plugin().manifest.fields.find((f) => f.key === key)!),
  );
  readonly actions = computed(() =>
    this.template().actions.map((key) =>
      this.plugin().manifest.actions.find((a) => a.key === key)!,
    ),
  );
  readonly rows = computed(() => {
    const rows = this.plugin().rows;
    if (!this.preview() || rows.length) return rows;
    return ['1', '2'].map((id) => ({
      id,
      values: Object.fromEntries(
        this.fields().map((f) => [
          f.key,
          f.type === 'checkbox'
            ? id === '1'
            : f.type === 'number'
              ? Number(id)
              : f.type === 'date'
                ? new Date().toISOString().slice(0, 10)
                : f.type === 'multiline'
                  ? f.label + ' 1\n' + f.label + ' 2'
                  : f.label + ' ' + id,
        ]),
      ),
    }));
  });
  readonly demo = input(false);
  readonly locked = input(false);
  readonly simulated = output<UserPlugin['manifest']['actions'][number]>();
  readonly readonlyMode = computed(() => this.locked() || !!this.preview() || this.demo());
  readonly title = computed(
    () => this.fields().find((f) => f.key === this.template().summary?.[0]) ?? this.fields()[0]!,
  );
  readonly detailFields = computed(() => this.fields().filter((f) => f.key !== this.title().key));
  readonly summaryFields = computed(() => {
    const t = this.template(),
      title = this.title();
    return t.summary
      ? t.summary.slice(1).map((k) => this.fields().find((f) => f.key === k)!)
      : title.type === 'multiline' || title.optional || t.formats?.[title.key]
        ? this.fields()
        : this.detailFields();
  });
  readonly filterLabel = computed(
    () => this.fields().find((f) => f.key === this.template().filterBy)?.label,
  );
  readonly categories = computed(() => {
    const key = this.template().filterBy;
    return key
      ? [
          ...new Set(
            this.rows()
              .map((r) => String(r.values[key] ?? ''))
              .filter(Boolean),
          ),
        ].sort((a, b) => a.localeCompare(b, 'fr'))
      : [];
  });
  readonly category = linkedSignal<string[], string>({
    source: this.categories,
    computation: (options, prev) => (prev && options.includes(prev.value) ? prev.value : ''),
  });
  readonly calendarDay = signal('');
  readonly visible = computed(() => {
    const key = this.template().filterBy;
    const value = this.category();
    const date = this.plugin().manifest.calendar?.date;
    const rows = key && value ? this.rows().filter((r) => r.values[key] === value) : this.rows();
    if (!date) return rows;
    return rows
      .filter((r) => !this.calendarDay() || r.values[date] === this.calendarDay())
      .sort((a, b) => String(a.values[date]).localeCompare(String(b.values[date])));
  });
  readonly requestedRow = input<string | null>(null);
  readonly selected = linkedSignal(() => this.requestedRow() ?? '');
  private readonly editor = viewChild<ElementRef<HTMLFormElement>>('editor');
  private readonly editingRow = computed(() => this.draft()?.id ?? (this.draft() ? 'new' : null));
  readonly active = computed(() => this.visible().find((r) => r.id === this.selected()));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('detail');
  constructor() {
    afterRenderEffect(() => {
      if (!this.editingRow()) return;
      const form = this.editor()?.nativeElement;
      if (!form) return;
      form.scrollIntoView({ block: 'start' });
      form.querySelector<HTMLElement>('input,textarea')?.focus({ preventScroll: true });
    });
    afterRenderEffect(() => {
      const modal = this.dialog().nativeElement;
      if (this.active()) {
        if (!modal.open) modal.showModal();
      } else if (modal.open) modal.close();
    });
  }
  readonly display = displayPluginValue;
  run(rowId: string, action: UserPlugin['manifest']['actions'][number]) {
    if (this.demo()) return this.simulated.emit(action);
    if (this.readonlyMode()) return;
    const p = this.plugin();
    void this.plugins.change({
      type: 'action',
      pluginId: p.manifest.id,
      revision: p.revision,
      rowId,
      action: action.key,
    });
  }
  readonly deleteId = signal('');
  readonly draft = signal<{ id?: string; values: PluginValues; revision: string } | null>(null);
  begin(row?: UserPlugin['rows'][number]) {
    const p = this.plugin();
    if (this.readonlyMode()) return;
    if (this.dialog().nativeElement.open) this.dialog().nativeElement.close();
    this.plugins.error.set('');
    const date = p.manifest.calendar?.date;
    this.draft.set({
      id: row?.id,
      revision: p.revision,
      values: row?.values ?? {
        ...(date && this.calendarDay() ? { [date]: this.calendarDay() } : {}),
        ...Object.fromEntries(
          p.manifest.fields.filter((f) => f.type === 'checkbox').map((f) => [f.key, false]),
        ),
      },
    });
  }
  set(key: string, value: PluginValues[string]) {
    this.draft.update((d) => {
      if (!d) return d;
      const values = { ...d.values, [key]: value };
      if (value === '' && this.plugin().manifest.fields.some((f) => f.key === key && f.optional))
        delete values[key];
      return { ...d, values };
    });
  }
  async save() {
    const edit = this.draft();
    if (!edit || this.readonlyMode()) return;
    const issue = pluginValuesError(this.plugin().manifest, edit.values);
    if (issue) {
      this.plugins.error.set(issue);
      return;
    }
    const args = {
      pluginId: this.plugin().manifest.id,
      revision: edit.revision,
      values: edit.values,
    };
    const ok = await this.plugins.change(
      edit.id ? { type: 'edit', rowId: edit.id, ...args } : { type: 'add', ...args },
    );
    if (ok) {
      this.draft.set(null);
      const date = this.plugin().manifest.calendar?.date;
      const filter = this.template().filterBy;
      if (filter && this.category() && this.category() !== edit.values[filter])
        this.category.set('');
      if (date && this.calendarDay() !== edit.values[date]) this.calendarDay.set('');
    }
  }
  async remove(rowId: string) {
    const p = this.plugin();
    if (
      await this.plugins.change({
        type: 'remove',
        rowId,
        pluginId: p.manifest.id,
        revision: p.revision,
      })
    )
      this.deleteId.set('');
  }
}
