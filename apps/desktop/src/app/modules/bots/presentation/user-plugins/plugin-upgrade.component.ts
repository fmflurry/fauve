import { translate } from '@/core/i18n';
import { PluginViewEditor, viewForFields } from './plugin-view-editor.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
  DestroyRef,
  output,
} from '@angular/core';
import {
  defaultRecordsTemplate,
  pluginDesign,
  planPluginUpgrade,
  viewGuide,
  type UserPlugin,
  type PluginDesign,
} from '@fauve/shared';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';
import { PluginPanel } from './plugin-panel.component';

@Component({
  selector: 'fauve-plugin-upgrade',
  imports: [PluginViewEditor, PluginPanel],
  styles:
    'fieldset{display:grid;gap:1rem;min-width:0;margin:0;padding:0;border:0} li{margin-block:.3rem}',
  styleUrl: './user-plugins.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section>
      <div class="bar">
        <h3>{{ tr('Edit fields and view') }}</h3>
        <button (click)="cancel.emit()" [disabled]="plugins.busy()">{{ tr('Undo') }}</button>
      </div>
      @if (stale()) {
        <p role="alert">
          {{ tr('The plugin has changed. Close this preview and resume editing.') }}
        </p>
      } @else {
        <label
          >{{ tr('What would you like to add or change?') }}
          <textarea
            #prompt
            maxlength="1000"
            [disabled]="busy()"
            (input)="idea.set(prompt.value)"
            [placeholder]="
              tr('Add a category, filter by category and open details in a window on click.')
            "
          ></textarea>
        </label>
        <small>{{
          tr(
            'The model receives your request, field definitions and view. Records stay on the gateway.'
          )
        }}</small>
        <div class="bar">
          <button [disabled]="busy() || !idea().trim() || !design()" (click)="propose()">
            {{ plugins.drafting() ? tr('Creating preview…') : tr('Create preview') }}
          </button>
        </div>
        <details>
          <summary>{{ tr('Edit JSON definition') }}</summary>
          <label
            >{{ tr('Fields and view')
            }}<textarea
              #code
              rows="12"
              maxlength="16384"
              [disabled]="busy()"
              [value]="source()"
              (input)="source.set(code.value)"
            ></textarea>
          </label>
          <small>{{
            tr(
              'You can switch from text to multiline or add text and multiline fields with optional enabled. {0}',
              guide
            )
          }}</small>
        </details>
        @if (design(); as d) {
          <fieldset [disabled]="busy()">
            <details>
              <summary>{{ tr('Customize fields without code') }}</summary>
              @for (f of d.fields; track f.key) {
                @if (f.type === 'text') {
                  <div class="bar">
                    {{ f.label
                    }}<button (click)="widen(d, f.key)">{{ tr('Switch to multiline') }}</button>
                  </div>
                }
              }
              @if (d.fields.length < 8) {
                <label
                  >{{ tr('New field')
                  }}<input #name maxlength="48" [placeholder]="tr('Field name')"
                /></label>
                <label
                  >{{ tr('New field type')
                  }}<select #kind>
                    <option value="multiline">{{ tr('Multiline text') }}</option>
                    <option value="text">{{ tr('Short text') }}</option>
                  </select></label
                >
                <button (click)="addField(d, name.value, kind.value); name.value = ''">
                  {{ tr('Add optional field') }}
                </button>
              } @else {
                <small>{{ tr('All eight fields are in use.') }}</small>
              }
              <button (click)="use(plugin().manifest); replace.set(false); proposed.set(false)">
                {{ tr('Revert to installed version') }}
              </button>
            </details>
            <fauve-plugin-view-editor
              [design]="d"
              (edited)="use({ fields: d.fields, view: $event, calendar: d.calendar })"
              (calendarChange)="use({ fields: d.fields, view: d.view, calendar: $event })"
            />
          </fieldset>
        }
        @if (plan(); as result) {
          @if (!result.ok) {
            <p role="alert">{{ result.reason }}</p>
          } @else if (changed()) {
            <h3>{{ tr('Preview · v{0}', result.manifest.version) }}</h3>
            <ul>
              @for (change of changes(); track $index) {
                <li>{{ change }}</li>
              }
            </ul>
            @if (result.template) {
              <label class="check"
                ><input
                  type="checkbox"
                  #reset
                  [checked]="replace()"
                  (change)="replace.set(reset.checked)"
                />{{ tr('Replace my personal display with the new view') }}</label
              >
              @if (!replace()) {
                <small>{{ tr('Your personal display still takes priority.') }}</small>
              }
            }
            @if (plugin().rows.length) {
              <label class="check"
                ><input
                  type="checkbox"
                  #demo
                  [checked]="examples()"
                  (change)="examples.set(demo.checked)"
                />{{ tr('Try with sample records') }}</label
              >
            } @else {
              <small>{{ tr('Sample records for preview') }}</small>
            }
            <fauve-plugin-panel
              [plugin]="preview()!"
              [preview]="preview()!.template ?? defaults()!"
              [locked]="true"
            />
            <small>{{
              tr(
                'The {0} records and permissions will be kept. New fields will be empty on existing records.',
                plugin().rows.length
              )
            }}</small>
            <button class="primary" [disabled]="busy()" (click)="save()">
              {{ tr('Save update') }}
            </button>
          } @else if (proposed()) {
            <p role="status">{{ tr('No changes suggested. Try a more specific request.') }}</p>
          }
        } @else {
          <p role="alert">{{ tr('Check the JSON for the fields and view.') }}</p>
        }
      }
    </section>
  `,
})
export class PluginUpgrade {
  protected readonly tr = translate;

  readonly plugin = input.required<UserPlugin>();
  readonly cancel = output<void>();
  readonly plugins = inject(UserPluginsFacade);
  readonly idea = signal('');
  readonly source = signal('');
  readonly examples = signal(false);
  readonly proposed = signal(false);
  readonly replace = signal(false);
  readonly guide = viewGuide;
  readonly busy = computed(() => this.plugins.busy() || this.plugins.drafting());
  private revision = '';
  readonly stale = computed(() => this.plugin().revision !== this.revision);
  readonly design = computed(() => {
    try {
      return pluginDesign.safeParse(JSON.parse(this.source())).data;
    } catch {
      return undefined;
    }
  });
  readonly plan = computed(() => {
    const design = this.design();
    return design && planPluginUpgrade(this.plugin(), design);
  });
  readonly changes = computed(() => {
    const m = this.plugin().manifest,
      design = this.design();
    if (!design) return [];
    const list = design.fields.flatMap((f) => {
      const old = m.fields.find((o) => o.key === f.key);
      if (!old) return [translate('New field · ') + f.label + ' (' + f.type + ')'];
      return old.label !== f.label || old.type !== f.type
        ? [old.label + ' (' + old.type + ') → ' + f.label + ' (' + f.type + ')']
        : [];
    });
    if (m.fields.map((f) => f.key).join() !== design.fields.map((f) => f.key).join())
      list.push(translate('Order · ') + design.fields.map((f) => f.label).join(', '));
    if (JSON.stringify(m.view) !== JSON.stringify(design.view))
      list.push(
        translate('View changed · ') +
          (design.view?.summary ? translate('open in dialog') : translate('details in list')),
      );
    if (JSON.stringify(m.calendar) !== JSON.stringify(design.calendar))
      list.push(
        design.calendar
          ? translate('Calendar view · ') + design.calendar.date + ' · ' + design.calendar.title
          : translate('Remove the calendar and disconnect calendars. Apple events will be kept.'),
      );
    return list;
  });
  readonly changed = computed(() => this.changes().length > 0);
  readonly preview = computed(() => {
    const plan = this.plan();
    return plan?.ok
      ? {
          ...this.plugin(),
          rows: this.examples() ? [] : this.plugin().rows,
          manifest: plan.manifest,
          template: this.replace() ? undefined : plan.template,
        }
      : null;
  });
  readonly defaults = computed(() => {
    const p = this.preview();
    return p && defaultRecordsTemplate(p.manifest);
  });
  constructor() {
    inject(DestroyRef).onDestroy(() => this.plugins.cancelDraft());
  }
  ngOnInit() {
    this.revision = this.plugin().revision;
    this.use(this.plugin().manifest);
  }
  use({ fields, view, calendar }: PluginDesign) {
    this.source.set(JSON.stringify({ fields, view, calendar }, null, 2));
  }
  addField(design: PluginDesign, label: string, kind: string) {
    if (!label.trim() || design.fields.length >= 8) return;
    let n = 1;
    while (design.fields.some((f) => f.key === 'champ' + n)) n++;
    this.use({
      ...design,
      fields: [
        ...design.fields,
        {
          key: 'champ' + n,
          label: label.trim(),
          type: kind === 'text' ? 'text' : 'multiline',
          optional: true,
        },
      ],
    });
  }
  widen(design: PluginDesign, key: string) {
    const fields = design.fields.map((f) =>
      f.key === key ? { ...f, type: 'multiline' as const } : f,
    );
    this.use({ fields, view: viewForFields(design.view, fields), calendar: design.calendar });
  }
  async propose() {
    const design = this.design();
    if (!design || this.stale()) return;
    const proposal = await this.plugins.draft(this.idea(), {
      pluginId: this.plugin().manifest.id,
      design,
    });
    if (proposal) {
      this.use(proposal);
      this.proposed.set(true);
    }
  }
  async save() {
    const design = this.design();
    if (!design || !this.plan()?.ok || this.stale()) return;
    if (
      await this.plugins.change({
        type: 'upgrade',
        pluginId: this.plugin().manifest.id,
        revision: this.revision,
        design,
        resetTemplate: this.replace(),
      })
    )
      this.cancel.emit();
  }
}
