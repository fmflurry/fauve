import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import type { AgendaMonth, AgendaRule, CalendarEvent } from '@fauve/shared';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';

@Component({
  selector: 'fauve-agenda-rule',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './user-plugins.css',
  styles: `
    :host,
    details {
      width: 100%;
    }
    details {
      background: transparent;
      padding: 0.65rem 0.8rem;
      border-radius: 1rem;
    }
    summary {
      font-weight: 550;
    }
    small {
      display: block;
    }
    label {
      display: flex;
      flex-direction: column;
    }
  `,
  template: `
    <details #panel (toggle)="expanded.set(panel.open)">
      <summary>
        {{
          saved()
            ? tr(
                '{0} · Edit',
                saved()!.minutes ? tr('{0} min before', saved()!.minutes) : tr('At the start')
              )
            : tr('Reminder and actions')
        }}
      </summary>
      @if (expanded()) {
        <label
          >{{ tr('Trigger') }}
          <select #time [value]="draft().minutes" (change)="patch({ minutes: +time.value })">
            <option value="0">{{ tr('At the start') }}</option>
            @for (n of delays(); track n) {
              <option [selected]="draft().minutes === n" [value]="n">
                {{
                  tr(
                    '{0} before',
                    n === 10080
                      ? tr('1 week')
                      : n === 1440
                        ? tr('1 day')
                        : n % 60 === 0
                          ? tr('{0} h', n / 60)
                          : tr('{0} min', n)
                  )
                }}
              </option>
            }
          </select>
        </label>
        <label class="check"
          ><input
            type="checkbox"
            #notify
            [checked]="draft().notify"
            (change)="patch({ notify: notify.checked })"
          />{{ tr('Notify me') }}</label
        >
        <label
          >{{ tr('Routine') }}
          <select #routine (change)="patch({ routineId: routine.value || null })">
            <option value="">{{ tr('None|routine') }}</option>
            @for (r of month().routines; track r.id) {
              <option [value]="r.id" [selected]="draft().routineId === r.id">{{ r.name }}</option>
            }
          </select>
        </label>
        @if (!month().routines.length) {
          <small>{{ tr('Add a routine to a private golem to choose it here.') }}</small>
        }
        @if (actions().length) {
          <label
            >{{ tr('Plugin action') }}
            <select #action (change)="patch({ action: actions()[+action.value]?.value ?? null })">
              <option value="-1">{{ tr('None|action') }}</option>
              @for (a of actions(); track $index) {
                <option [value]="$index" [selected]="matches(a.value)">{{ a.label }}</option>
              }
            </select>
          </label>
        }
        @if (month().scheduler === false) {
          <small role="alert">{{ tr('The scheduler is disabled in gateway settings.') }}</small>
        }
        <small>{{ tr('Once for this event. Notifications go to your subscribed devices.') }}</small>
        <div class="bar">
          <button
            class="primary"
            [disabled]="busy() || !(draft().notify || draft().routineId || draft().action)"
            (click)="save.emit(draft())"
          >
            {{ tr('Save trigger') }}
          </button>
          @if (saved()) {
            <button class="danger" [disabled]="busy()" (click)="clear()">{{ tr('Remove') }}</button>
          }
        </div>
      }
    </details>
  `,
})
export class AgendaRuleView {
  protected readonly tr = translate;

  readonly expanded = signal(false);
  readonly month = input.required<AgendaMonth>();
  readonly event = input.required<CalendarEvent>();
  readonly busy = input(false);
  readonly save = output<AgendaRule>();

  private readonly plugins = inject(UserPluginsFacade);
  readonly saved = computed(() => {
    const e = this.event();
    return this.month().rules.find(
      (r) => r.id === e.id && r.calendarId === e.calendarId && r.startMs === e.startMs,
    );
  });
  readonly delays = computed(() => {
    const presets = [5, 10, 15, 30, 60, 120, 1440, 10080];
    const saved = this.saved()?.minutes;
    return saved && !presets.includes(saved) ? [...presets, saved].sort((a, b) => a - b) : presets;
  });
  readonly draft = linkedSignal<AgendaRule>(() => {
    const { id, calendarId, startMs } = this.event();
    return (
      this.saved() ?? {
        id,
        calendarId,
        startMs,
        minutes: 0,
        notify: false,
        routineId: null,
        action: null,
      }
    );
  });
  readonly actions = computed(() =>
    this.plugins.active().flatMap(({ manifest, rows }) =>
      rows.flatMap((row) =>
        manifest.actions.map((a) => ({
          value: { pluginId: manifest.id, rowId: row.id, action: a.key },
          label: [
            manifest.name,
            String(row.values[manifest.fields[0]!.key] ?? '').slice(0, 60),
            a.label,
          ].join(' · '),
        })),
      ),
    ),
  );
  matches(a: NonNullable<AgendaRule['action']>) {
    const current = this.draft().action;
    return (
      current?.action === a.action && current.pluginId === a.pluginId && current.rowId === a.rowId
    );
  }
  patch(change: Partial<AgendaRule>) {
    this.draft.update((r) => ({ ...r, ...change }));
  }
  clear() {
    this.save.emit({ ...this.draft(), notify: false, routineId: null, action: null });
  }
}
