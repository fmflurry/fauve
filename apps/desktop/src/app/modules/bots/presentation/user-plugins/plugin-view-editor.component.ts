import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  linkedSignal,
  input,
  output,
} from '@angular/core';
import type { PluginDesign, RecordsView } from '@fauve/shared';

@Component({
  selector: 'fauve-plugin-view-editor',
  styleUrl: './user-plugins.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: 'details[open] {display:grid; gap:.3rem} .check{min-height:2rem}',
  template: `
    <details>
      <summary>{{ tr('Customize view without code') }}</summary>
      @if (dates().length && titles().length) {
        <label
          >{{ tr('Calendar view with optional Apple Calendar connection') }}
          <select #date (change)="setCalendar(date.value, design().calendar?.title)">
            <option value="" [selected]="!design().calendar">{{ tr('No calendar') }}</option>
            @for (f of dates(); track f.key) {
              <option [value]="f.key" [selected]="f.key === design().calendar?.date">
                {{ f.label }}
              </option>
            }
          </select>
        </label>
        @if (design().calendar; as calendar) {
          <label
            >{{ tr('Calendar title') }}
            <select #heading (change)="setCalendar(calendar.date, heading.value)">
              @for (f of titles(); track f.key) {
                <option [value]="f.key" [selected]="f.key === calendar.title">{{ f.label }}</option>
              }
            </select>
          </label>
        }
      }
      <label
        >{{ tr('Layout') }}
        <select #layout (change)="setLayout(layout.value)">
          <option value="cards" [selected]="!view().layout || view().layout === 'cards'">
            {{ tr('Cards') }}
          </option>
          <option value="grid" [selected]="view().layout === 'grid'">{{ tr('Grid') }}</option>
          <option value="list" [selected]="view().layout === 'list'">{{ tr('List') }}</option>
        </select>
      </label>
      <label
        >{{ tr('Filter by') }}
        <select #filter (change)="update({ filterBy: filter.value || undefined })">
          <option value="" [selected]="!view().filterBy">{{ tr('No filter') }}</option>
          @for (f of design().fields; track f.key) {
            @if (f.type === 'text') {
              <option [value]="f.key" [selected]="view().filterBy === f.key">{{ f.label }}</option>
            }
          }
        </select>
      </label>
      <label
        >{{ tr('Click title to open record in dialog') }}
        <select #title (change)="setTitle(title.value)">
          <option value="" [selected]="!view().summary">{{ tr('Show details directly') }}</option>
          @for (f of design().fields; track f.key) {
            @if (!f.optional && f.type !== 'multiline') {
              <option [value]="f.key" [selected]="view().summary?.[0] === f.key">
                {{ f.label }}
              </option>
            }
          }
        </select>
      </label>
      @if (view().summary; as summary) {
        <small>{{ tr('Also show on card') }}</small>
        @for (f of design().fields; track f.key) {
          @if (f.key !== summary[0] && f.type !== 'multiline') {
            <label class="check"
              ><input
                type="checkbox"
                #include
                [checked]="summary.includes(f.key)"
                (change)="update({ summary: toggle(f.key, include.checked) })"
              />{{ f.label }}</label
            >
          }
        }
      }
      @for (f of design().fields; track f.key) {
        @if (f.type === 'multiline' || f.type === 'text') {
          <label
            >{{ tr('Format · {0}', f.label) }}
            <select #format (change)="setFormat(f.key, format.value)">
              <option value="" [selected]="!view().formats?.[f.key]">{{ tr('Text') }}</option>
              @if (f.type === 'multiline') {
                <option value="bullets" [selected]="view().formats?.[f.key] === 'bullets'">
                  {{ tr('Bulleted list') }}
                </option>
                <option value="steps" [selected]="view().formats?.[f.key] === 'steps'">
                  {{ tr('Numbered steps') }}
                </option>
              } @else {
                <option value="chips" [selected]="view().formats?.[f.key] === 'chips'">
                  {{ tr('Comma-separated tags') }}
                </option>
              }
            </select>
          </label>
        }
      }
    </details>
  `,
})
export class PluginViewEditor {
  protected readonly tr = translate;

  readonly design = input.required<PluginDesign>();
  readonly edited = output<RecordsView>();
  readonly calendarChange = output<PluginDesign['calendar']>();
  readonly dates = computed(() => this.design().fields.filter((f) => f.type === 'date'));
  readonly titles = computed(() =>
    this.design().fields.filter((f) => f.type === 'text' && !f.optional),
  );
  setCalendar(date: string, title = this.titles()[0]!.key) {
    this.calendarChange.emit(date ? { title, date } : undefined);
  }
  readonly view = linkedSignal<RecordsView>(() => this.design().view ?? {});
  update(patch: RecordsView) {
    // Two changes can arrive before Angular propagates the parent input again.
    this.view.update((current) => ({ ...current, ...patch }));
    this.edited.emit(this.view());
  }
  toggle(key: string, on: boolean) {
    const keys = this.view().summary ?? [];
    return on ? [...keys, key] : keys.filter((k) => k !== key);
  }
  setTitle(key: string) {
    const others =
      this.view()
        .summary?.slice(1)
        .filter((k) => k !== key) ?? [];
    this.update({ summary: key ? [key, ...others] : undefined });
  }
  setLayout(layout: string) {
    if (layout === 'list' || layout === 'cards' || layout === 'grid') this.update({ layout });
  }
  setFormat(key: string, value: string) {
    const formats = { ...this.view().formats };
    if (value === 'chips' || value === 'steps' || value === 'bullets') formats[key] = value;
    else delete formats[key];
    this.update({ formats: Object.keys(formats).length ? formats : undefined });
  }
}

// Manual field edits can invalidate parts of an otherwise valid view.
export function viewForFields(view: RecordsView | undefined, fields: PluginDesign['fields']) {
  if (!view) return undefined;
  const next = structuredClone(view);
  const field = (key: string) => fields.find((f) => f.key === key);
  if (next.filterBy && field(next.filterBy)?.type !== 'text') delete next.filterBy;
  if (next.summary) {
    const title = field(next.summary[0]!);
    if (!title || title.optional || title.type === 'multiline') delete next.summary;
    else next.summary = next.summary.filter((k) => field(k) && field(k)?.type !== 'multiline');
  }
  if (next.formats) {
    for (const [key, format] of Object.entries(next.formats)) {
      if (field(key)?.type !== (format === 'chips' ? 'text' : 'multiline'))
        delete next.formats[key];
    }
  }
  return next;
}
