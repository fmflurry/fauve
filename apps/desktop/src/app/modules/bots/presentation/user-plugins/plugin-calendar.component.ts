import { PluginSkeleton } from './plugin-skeleton.component';
import { locale, translate } from '@/core/i18n';
import { RouterLink } from '@angular/router';
import {
  agendaMonth,
  eventCategory,
  localCalendar,
  type AgendaCategory,
  type AgendaCommand,
  type AgendaMonth,
  type AgendaState,
  type AgendaRule,
} from '@fauve/shared';
import { AgendaCategoriesView, reminderSummary } from './agenda-categories.component';
import { AgendaRuleView } from './agenda-rule.component';
import { MeetingDetailsView } from './meeting-details.component';
import {
  ChangeDetectionStrategy,
  ElementRef,
  viewChild,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  calendarList,
  calendarMonth,
  type CalendarDraft,
  type CalendarEvent,
  type CalendarMonth,
  type CalendarOperation,
  type PluginCalendar,
  type UserPlugin,
} from '@fauve/shared';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';

function isoDay(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
function shift(day: string, delta: number) {
  const date = new Date(day + 'T12:00');
  date.setDate(date.getDate() + delta);
  return isoDay(date);
}
function occurs(e: CalendarEvent, day: string) {
  return e.start.slice(0, 10) <= day && (e.end > day + 'T00:00' || e.start.slice(0, 10) === day);
}
type Edit = {
  category: string;
  calendarId: string;
  draft: CalendarDraft;
  original?: CalendarEvent;
};
@Component({
  selector: 'fauve-plugin-calendar',
  imports: [PluginSkeleton, AgendaCategoriesView, AgendaRuleView, MeetingDetailsView, RouterLink],
  styleUrls: [
    './user-plugins.css',
    './plugin-calendar.component.css',
    '../places/plugin-stone.css',
  ],
  templateUrl: './plugin-calendar.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginCalendarView {
  protected readonly tr = translate;

  readonly plugin = input<UserPlugin>();
  readonly agenda = input<AgendaState | null>(null);
  readonly initialDay = input<string | null>(null);
  readonly sources = signal(false);
  readonly categoryEditor = signal<AgendaState | null>(null);
  readonly localCalendar = localCalendar;
  readonly summary = reminderSummary;
  openCategories() {
    this.showDetails();
    this.categoryEditor.set(this.agenda());
    this.error.set('');
    this.notice.set('');
  }
  saveCategories(categories: AgendaCategory[]) {
    return this.applyAgenda(
      { type: 'categories', categories, revision: this.categoryEditor()!.revision },
      categories.length < this.categoryEditor()!.categories.length
        ? translate('Category deleted.')
        : translate('Category saved.'),
    );
  }
  choice(event: CalendarEvent) {
    return (
      this.agendaData()?.assignments.find(
        (a) =>
          a.calendarId === event.calendarId && a.id === event.id && a.startMs === event.startMs,
      )?.category ?? 'auto'
    );
  }
  category(event: CalendarEvent, choice = this.choice(event)) {
    const calendar =
      event.calendarId === localCalendar
        ? undefined
        : this.data()?.calendars.find((c) => c.id === event.calendarId);
    return eventCategory(this.agenda()!.categories, event, calendar, choice);
  }
  individual(event: CalendarEvent) {
    return this.agendaData()?.rules.some(
      (r) =>
        r.notify &&
        r.calendarId === event.calendarId &&
        r.id === event.id &&
        r.startMs === event.startMs,
    );
  }
  classify({ calendarId, id, startMs }: CalendarEvent, category: string) {
    return this.applyAgenda(
      {
        type: 'classify',
        assignment: { calendarId, id, startMs, category },
        revision: this.agenda()!.revision,
      },
      translate('Sorting saved.'),
    );
  }
  editCategory(category: string) {
    this.edit.update((e) => e && { ...e, category });
  }
  private sourcesRevision = '';
  readonly mapped = computed(() => this.plugins.active().filter((p) => p.manifest.calendar));
  readonly mappedIds = signal<string[]>([]);
  private readonly details = viewChild.required<ElementRef<HTMLElement>>('details');
  private showDetails() {
    const node = this.details().nativeElement;
    requestAnimationFrame(() => {
      if (node.isConnected && node.getBoundingClientRect().top > window.innerHeight / 2)
        node.scrollIntoView({ block: 'start' });
    });
  }
  readonly agendaData = computed(() =>
    this.agenda() ? (this.data() as AgendaMonth | null) : null,
  );
  readonly preview = input(false);
  readonly dayChange = output<string>();
  readonly plugins = inject(UserPluginsFacade);
  readonly today = signal(isoDay(new Date()));
  readonly weekdays = computed(() => {
    const format = new Intl.DateTimeFormat(locale(), { weekday: 'short' });
    return Array.from({ length: 7 }, (_, index) => format.format(new Date(2024, 0, index + 1)));
  });
  readonly day = signal(this.today());
  readonly month = computed(() => this.day().slice(0, 7));
  readonly monthName = computed(() =>
    new Date(this.month() + '-01T12:00').toLocaleDateString(locale(), {
      month: 'long',
      year: 'numeric',
    }),
  );
  readonly dayName = computed(() =>
    new Date(this.day() + 'T12:00').toLocaleDateString(locale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }),
  );
  readonly connected = computed(
    () => (!!this.agenda() || !!this.plugin()?.calendarIds?.length) && !this.preview(),
  );
  readonly data = signal<CalendarMonth | null>(null);
  readonly edit = signal<Edit | null>(null);
  readonly removing = signal(false);
  readonly choices = signal<PluginCalendar[] | null>(null);
  readonly selected = signal<string[]>([]);
  protected readonly connectedIds = computed(
    () => new Set(this.agenda()?.ids ?? this.plugin()?.calendarIds),
  );
  readonly busy = signal(false);
  readonly loading = signal(false);
  readonly discovering = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly writable = computed(() => this.data()?.calendars.filter((c) => c.writable) ?? []);
  readonly events = computed(() => this.data()?.events.filter((e) => occurs(e, this.day())) ?? []);
  readonly days = computed(() => {
    const first = this.month() + '-01';
    const weekday = (new Date(first + 'T12:00').getDay() + 6) % 7;
    const byDay = new Map<string, string[]>();
    const p = this.plugin();
    if (p)
      for (const row of p.rows) {
        const key = p.manifest.calendar!.date;
        const day = String(row.values[key]);
        const entries = byDay.get(day) ?? [];
        entries.push(String(row.values[p.manifest.calendar!.title]));
        byDay.set(day, entries);
      }
    const events = this.data()?.events ?? [];
    return Array.from({ length: 31 }, (_, i) => {
      const day = shift(first, i);
      const local = byDay.get(day) ?? [];
      const remote = events.filter((e) => occurs(e, day));
      return {
        day,
        n: i + 1,
        column: i === 0 ? weekday + 1 : null,
        count: local.length + remote.length,
        first: remote[0]?.title ?? local[0],
      };
    }).filter((cell) => cell.day.startsWith(this.month()));
  });
  private readonly pluginRevisions = computed(() =>
    this.agenda()?.sources.length
      ? this.mapped()
          .filter((p) => this.agenda()!.sources.includes(p.manifest.id))
          .map((p) => p.revision)
          .join(',')
      : '',
  );
  protected readonly source = computed(() => this.agenda() ?? this.plugin()!, {
    equal: (a, b) => a.revision === b.revision,
  });
  private sequence = 0;
  constructor() {
    effect(() => {
      const day = this.initialDay();
      if (day && /^(19|20|21)\d\d-\d\d-\d\d$/.test(day) && isoDay(new Date(day + 'T12:00')) === day)
        this.choose(day);
      else
        untracked(() => {
          const today = this.agenda()?.today;
          if (today) {
            this.today.set(today);
            this.choose(today);
          }
        });
    });
    effect((onCleanup) => {
      const p = this.source();
      const month = this.month();
      this.pluginRevisions();
      const active = this.connected();

      untracked(() => {
        this.data.set(null);
        this.error.set('');
        this.loading.set(false);
        if (active && !document.hidden) void this.load(p, month);
      });
      const refresh = () => {
        if (!document.hidden && !this.agenda()) this.today.set(isoDay(new Date()));
        if (
          active &&
          !document.hidden &&
          !this.loading() &&
          !this.busy() &&
          !this.edit() &&
          !this.sources() &&
          !this.categoryEditor() &&
          !this.details().nativeElement.querySelector('fauve-agenda-rule details[open]') &&
          !this.choices()
        )
          void this.load(p, month);
      };
      const timer = active ? setInterval(refresh, 60000) : undefined;
      document.addEventListener('visibilitychange', refresh);
      onCleanup(() => {
        this.sequence++;
        clearInterval(timer);
        document.removeEventListener('visibilitychange', refresh);
      });
    });
  }
  choose(day: string, reveal = false) {
    if (reveal && this.agenda()) this.showDetails();

    this.day.set(day);
    this.dayChange.emit(day);
    this.notice.set('');
  }
  move(delta: number) {
    const d = new Date(this.month() + '-01T12:00');
    d.setMonth(d.getMonth() + delta);
    if (d.getFullYear() >= 1900 && d.getFullYear() <= 2199) this.choose(isoDay(d));
  }
  range(event: CalendarEvent) {
    if (event.allDay) return translate('All day');
    const stamp = (value: string) =>
      value.startsWith(this.day())
        ? value.slice(11)
        : value.slice(8, 10) + '/' + value.slice(5, 7) + ' ' + value.slice(11);
    return stamp(event.start) + ' – ' + stamp(event.end);
  }
  name(id: string) {
    return this.data()?.calendars.find((c) => c.id === id)?.name;
  }
  canWrite(id: string) {
    return this.writable().some((c) => c.id === id);
  }
  async load(p = this.source(), month = this.month()) {
    if (!this.connected()) return;
    const seq = ++this.sequence;
    this.loading.set(true);
    try {
      const value = await this.plugins.calendar(p, { type: 'month', month });
      const result = this.agenda() ? agendaMonth.parse(value) : calendarMonth.parse(value);
      if (seq === this.sequence) {
        if (this.agenda())
          this.today.set(
            new Intl.DateTimeFormat('sv-SE', { timeZone: result.zone }).format(new Date()),
          );
        this.data.set(result);
        this.error.set('');
      }
    } catch (e) {
      if (seq === this.sequence) this.error.set(this.message(e));
    } finally {
      if (seq === this.sequence) this.loading.set(false);
    }
  }
  private message(error: unknown) {
    return error instanceof Error && 'code' in error && error.code === 'plugin_error'
      ? error.message
      : translate('Calendar unavailable. Check the gateway and try again.');
  }
  async discover() {
    this.busy.set(true);
    this.discovering.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const options = calendarList.parse(
        await this.plugins.calendar(this.source(), { type: 'list' }),
      );
      this.choices.set(options);
      this.selected.set(options.filter((c) => this.connectedIds().has(c.id)).map((c) => c.id));
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.busy.set(false);
      this.discovering.set(false);
    }
  }
  toggle(id: string, checked: boolean) {
    this.selected.update((ids) => (checked ? [...ids, id] : ids.filter((k) => k !== id)));
  }
  async connect(ids: string[]) {
    const agenda = this.agenda();
    if (agenda) {
      await this.applyAgenda(
        { type: 'connect', revision: this.sourcesRevision, ids, sources: this.mappedIds() },
        translate('Sources saved.'),
      );
      return;
    }
    const p = this.plugin()!;
    if (
      await this.plugins.change({
        type: 'calendars',
        pluginId: p.manifest.id,
        revision: p.revision,
        ids,
      })
    ) {
      this.choices.set(null);
      this.edit.set(null);
      this.notice.set(
        ids.length
          ? translate('Calendars selected.')
          : translate('Calendars disconnected. Apple events were kept.'),
      );
    }
  }
  openSources() {
    this.showDetails();
    this.sources.set(true);
    const state = this.agenda()!;
    this.sourcesRevision = state.revision;
    this.selected.set(state.ids);
    this.mappedIds.set(state.sources);
    this.notice.set('');
    this.error.set('');
  }
  toggleMapped(id: string, checked: boolean) {
    this.mappedIds.update((ids) => (checked ? [...ids, id] : ids.filter((k) => k !== id)));
  }
  closeSources() {
    this.sources.set(false);
    this.choices.set(null);
  }
  saveRule(rule: AgendaRule) {
    return this.applyAgenda(
      { type: 'rule', rule, revision: this.agenda()!.revision },
      rule.notify || rule.routineId || rule.action
        ? translate('Trigger saved.')
        : translate('Trigger removed.'),
    );
  }
  private async applyAgenda(cmd: AgendaCommand, notice: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.plugins.agendaCall(cmd);
      this.closeSources();
      this.categoryEditor.set(null);

      this.notice.set(notice);
    } catch (error) {
      this.error.set(this.message(error));
    } finally {
      this.busy.set(false);
    }
  }
  open(original?: CalendarEvent) {
    this.showDetails();
    const draft = original
      ? {
          title: original.title,
          start: original.start,
          end: original.end,
          location: original.location,
          allDay: original.allDay,
        }
      : {
          title: '',
          location: '',
          start: this.day() + 'T09:00',
          end: this.day() + 'T10:00',
          allDay: false,
        };
    this.removing.set(false);
    this.notice.set('');
    this.edit.set({
      category: original ? this.choice(original) : 'auto',
      calendarId: original?.calendarId ?? this.writable()[0]!.id,
      draft,
      original,
    });
  }
  change(patch: Partial<CalendarDraft>) {
    this.edit.update((e) => e && { ...e, draft: { ...e.draft, ...patch } });
  }
  selectCalendar(calendarId: string) {
    this.edit.update((e) => e && { ...e, calendarId });
  }
  toggleDay(checked: boolean) {
    const start = this.edit()!.draft.start.slice(0, 10) || this.day();
    this.change({
      allDay: checked,
      start: start + (checked ? 'T00:00' : 'T09:00'),
      end: checked ? shift(start, 1) + 'T00:00' : start + 'T10:00',
    });
  }
  async write(remove = false) {
    const edit = this.edit();
    if (!edit || this.busy()) return;
    const { calendarId, draft, original } = edit;
    if (remove && (!original || !this.removing())) return;
    const occurrence = original && {
      id: original.id,
      startMs: original.startMs,
      modified: original.modified,
    };
    const op: CalendarOperation = occurrence
      ? remove
        ? { type: 'remove', calendarId, occurrence }
        : { type: 'update', calendarId, occurrence, draft }
      : { type: 'create', calendarId, draft };
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    this.sequence++;
    this.loading.set(false);
    try {
      await this.plugins.calendar(
        this.source(),
        op,
        this.agenda() && calendarId === localCalendar && !remove ? edit.category : undefined,
      );
      this.edit.set(null);
      const previousMonth = this.month();
      if (!remove) this.choose(draft.start.slice(0, 10));
      this.notice.set(
        this.agenda()
          ? remove
            ? translate('Event deleted.')
            : translate('Event saved.')
          : remove
            ? translate('Event deleted in Calendar.')
            : translate('Event saved in Calendar.'),
      );
      if (!this.agenda() && previousMonth === this.month()) await this.load();
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.busy.set(false);
    }
  }
}
