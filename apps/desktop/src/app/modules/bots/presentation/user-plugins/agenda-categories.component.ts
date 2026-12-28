import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import type { AgendaCategory } from '@fauve/shared';

export function reminderSummary(category: AgendaCategory) {
  return (
    [
      category.eve && translate('The day before at ') + category.eve,
      category.day && translate('On the same day at ') + category.day,
    ]
      .filter(Boolean)
      .join(' · ') || translate('No reminder')
  );
}

@Component({
  selector: 'fauve-agenda-categories',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './user-plugins.css',
  styles: `
    label {
      display: grid;
    }
    details {
      background: transparent;
      padding: 0.6rem;
    }
    textarea {
      font: inherit;
      min-height: 4.5rem;
    }
    .slot {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 7.5rem;
      gap: 0.4rem;
      align-items: center;
    }
    .slot label {
      display: flex;
    }
    .slot input[type='time'] {
      max-width: 100%;
    }
    .bar strong,
    .bar select {
      flex: 1;
    }
    .bar select {
      min-width: 8rem;
    }
    .summary {
      color: var(--accent);
    }
    button {
      padding-inline: 0.75rem;
    }
  `,
  template: `
    <form (submit)="$event.preventDefault(); submit()">
      <div class="bar">
        <strong>{{ tr('Categories and reminders') }}</strong>
        <button type="button" [disabled]="busy()" (click)="cancel.emit()">{{ tr('Close') }}</button>
      </div>
      <div class="bar">
        <select
          #picker
          [attr.aria-label]="tr('Category to configure')"
          (change)="select(picker.value)"
        >
          @for (c of categories(); track c.id) {
            <option [value]="c.id" [selected]="draft().id === c.id">{{ c.name }}</option>
          }
          @if (creating()) {
            <option selected value="">{{ tr('New category') }}</option>
          }
        </select>
        <button
          type="button"
          [disabled]="busy() || creating() || categories().length >= 24"
          (click)="select('')"
        >
          {{ tr('+ Category') }}
        </button>
      </div>
      <details [open]="creating()">
        <summary>{{ tr('Name and automatic sorting') }}</summary>
        <label
          >{{ tr('Category name') }}
          <input
            required
            #name
            maxlength="48"
            [value]="draft().name"
            (input)="patch({ name: name.value })"
          />
        </label>
        <label
          >{{ tr('Comma-separated keywords') }}
          <textarea
            #terms
            [value]="keywords()"
            (input)="changeKeywords(terms.value)"
            [placeholder]="tr('E.g. sports, running, yoga')"
          ></textarea>
        </label>
        <small
          >{{
            tr(
              'Keywords apply to existing and future events. The title is checked first, then the calendar name.'
            )
          }}
          @if (draft().id === 'birthday') {
            {{ tr('Apple’s Birthdays calendar is automatically included.') }}
          }
        </small>
      </details>
      <strong>{{ tr('Default notifications') }}</strong>
      @for (slot of slots; track slot) {
        <div class="slot">
          <label class="check">
            <input
              #box
              type="checkbox"
              [checked]="draft()[slot] !== null"
              (change)="setTime(slot, box.checked ? '09:00' : null)"
            />
            {{ slot === 'eve' ? tr('The day before') : tr('On the same day') }}
          </label>
          <input
            #time
            type="time"
            required
            [disabled]="draft()[slot] === null"
            [attr.aria-label]="
              slot === 'eve' ? tr('Time on the previous day') : tr('Time on the same day')
            "
            [value]="draft()[slot] ?? '09:00'"
            (input)="setTime(slot, time.value)"
          />
        </div>
      }
      <small class="summary">{{ summary(draft()) }}</small>
      <small>{{
        tr(
          'Gateway time ({0}). Individual reminders override these notifications on subscribed devices.',
          zone()
        )
      }}</small>
      @if (paused()) {
        <small role="alert">{{ tr('The gateway scheduler is disabled.') }}</small>
      }
      @if (invalid()) {
        <small role="alert">{{ invalid() }}</small>
      }
      <div class="bar">
        @if (deleting()) {
          <small>{{ tr('Events will be sorted again automatically.') }}</small>
          <button type="button" class="danger" [disabled]="busy()" (click)="remove()">
            {{ tr('Confirm deletion') }}
          </button>
          <button type="button" (click)="deleting.set(false)">{{ tr('Undo') }}</button>
        } @else {
          <button class="primary" [disabled]="busy() || !!invalid() || !draft().name.trim()">
            {{ tr('Save category') }}
          </button>
          @if (draft().id !== 'birthday' && !creating()) {
            <button type="button" class="danger" [disabled]="busy()" (click)="deleting.set(true)">
              {{ tr('Delete') }}
            </button>
          }
        }
      </div>
    </form>
  `,
})
export class AgendaCategoriesView {
  protected readonly tr = translate;

  readonly categories = input.required<AgendaCategory[]>();
  readonly zone = input.required<string>();
  readonly paused = input(false);
  readonly busy = input(false);
  readonly save = output<AgendaCategory[]>();
  readonly cancel = output<void>();
  readonly summary = reminderSummary;
  readonly slots = ['eve', 'day'] as const;
  readonly deleting = signal(false);
  private readonly selected = signal<AgendaCategory | null>(null);
  readonly draft = computed(() => this.selected() ?? this.categories()[0]!);
  readonly creating = computed(() => !this.draft().id);
  private readonly terms = signal<string | null>(null);
  readonly keywords = computed(() => this.terms() ?? this.draft().keywords.join(', '));
  readonly words = computed(() =>
    this.keywords()
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  readonly invalid = computed(() => {
    const d = this.draft();
    if (
      this.categories().some(
        (c) => c.id !== d.id && c.name.toLowerCase() === d.name.trim().toLowerCase(),
      )
    )
      return translate('This name is already in use.');
    if (d.day === '' || d.eve === '') return translate('Set a time for each enabled reminder.');
    if (this.words().length > 16 || this.words().some((w) => w.length > 48))
      return translate('Use up to 16 keywords of 48 characters each.');
    return '';
  });
  changeKeywords(value: string) {
    this.terms.set(value);
  }
  select(id: string) {
    this.deleting.set(false);
    this.terms.set(null);
    this.selected.set(
      this.categories().find((c) => c.id === id) ?? {
        id: '',
        name: '',
        keywords: [],
        eve: null,
        day: null,
      },
    );
  }
  patch(patch: Partial<AgendaCategory>) {
    this.selected.set({ ...this.draft(), ...patch });
  }
  setTime(slot: 'eve' | 'day', time: string | null) {
    this.patch({ [slot]: time });
  }
  submit() {
    if (this.deleting() || this.invalid() || this.busy() || !this.draft().name.trim()) return;
    const draft = this.draft();
    const category = { ...draft, id: draft.id || crypto.randomUUID(), keywords: this.words() };
    this.save.emit(
      this.creating()
        ? [...this.categories(), category]
        : this.categories().map((c) => (c.id === category.id ? category : c)),
    );
  }
  remove() {
    this.save.emit(this.categories().filter((c) => c.id !== this.draft().id));
  }
}
