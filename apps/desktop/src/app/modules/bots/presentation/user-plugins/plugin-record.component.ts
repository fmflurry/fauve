import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { PluginValues, RecordsTemplate, UserPluginManifest } from '@fauve/shared';

type Field = UserPluginManifest['fields'][number];

@Component({
  selector: 'fauve-plugin-record',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (item of items(); track item.key) {
      <div [class.section]="item.section">
        @if (item.section) {
          <h4>{{ item.label }}</h4>
        } @else {
          <small>{{ item.label }} · </small>
        }
        @switch (item.format) {
          @case ('steps') {
            <ol>
              @for (line of item.lines; track $index) {
                <li>{{ line }}</li>
              }
            </ol>
          }
          @case ('bullets') {
            <ul>
              @for (line of item.lines; track $index) {
                <li>{{ line }}</li>
              }
            </ul>
          }
          @case ('chips') {
            @for (line of item.lines; track $index) {
              <span class="chip">{{ line }}</span>
            }
          }
          @default {
            <span>{{ item.text }}</span>
          }
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: 0.6rem;
      line-height: 1.55;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    :host:empty {
      display: none;
    }
    small {
      color: var(--muted);
      font-size: 0.9em;
    }
    .section {
      border-top: 1px solid var(--line);
      padding-top: 1rem;
      margin-top: 0.4rem;
    }
    h4 {
      margin: 0 0 0.45rem;
      font-size: 1em;
    }
    span {
      white-space: pre-wrap;
    }
    .chip {
      display: inline-block;
      background: color-mix(in srgb, var(--accent) 12%, transparent);
      color: var(--accent);
      border-radius: 1rem;
      padding: 0.1rem 0.6rem;
      margin: 0.13rem;
      font-size: 0.88em;
    }
    ul,
    ol {
      margin: 0.3rem 0;
      padding-inline-start: 1.6rem;
    }
    ol {
      list-style-type: decimal;
    }
    ul {
      list-style-type: disc;
    }
    li + li {
      margin-top: 0.35rem;
    }
    li::marker {
      color: var(--accent);
      font-weight: 650;
    }
  `,
})
export class PluginRecord {
  readonly fields = input.required<Field[]>();
  readonly values = input.required<PluginValues>();
  readonly formats = input<RecordsTemplate['formats']>();
  readonly items = computed(() =>
    this.fields().flatMap((f) => {
      const v = this.values()[f.key];
      if (v === undefined || v === '') return [];
      const text = displayPluginValue(v);
      const format = this.formats()?.[f.key];
      const lines = format
        ? text
            .split(format === 'chips' ? ',' : '\n')
            .map((l) => l.trim())
            .filter(Boolean)
        : [];
      return [{ key: f.key, label: f.label, section: f.type === 'multiline', text, format, lines }];
    }),
  );
}

export function displayPluginValue(value: PluginValues[string] | undefined) {
  return typeof value === 'boolean'
    ? value
      ? translate('✓ Yes')
      : translate('No')
    : String(value ?? '');
}
