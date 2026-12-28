import { PluginSkeleton } from './plugin-skeleton.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
  signal,
} from '@angular/core';
import {
  meetingDetails,
  type AgendaState,
  type CalendarEvent,
  type MeetingDetails,
  type UserPlugin,
} from '@fauve/shared';
import { translate, type Message } from '@/core/i18n';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';

type Attendee = MeetingDetails['attendees'][number];
const responses: Record<Attendee['status'], Message> = {
  accepted: 'Accepted',
  declined: 'Declined',
  tentative: 'Tentative',
  pending: 'Awaiting reply',
  delegated: 'Delegated',
  unknown: 'Status unknown',
};

@Component({
  selector: 'fauve-meeting-details',
  imports: [PluginSkeleton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./user-plugins.css', './meeting-details.component.css'],
  templateUrl: './meeting-details.component.html',
})
export class MeetingDetailsView {
  protected readonly tr = translate;
  protected readonly responses = responses;
  private readonly plugins = inject(UserPluginsFacade);
  readonly source = input.required<AgendaState | UserPlugin>();
  readonly event = input.required<CalendarEvent>();
  readonly expanded = signal(false);
  private readonly occurrence = computed(() => this.event(), {
    equal: (a, b) =>
      a.calendarId === b.calendarId &&
      a.id === b.id &&
      a.startMs === b.startMs &&
      a.modified === b.modified,
  });
  readonly meeting = resource({
    params: () =>
      this.expanded() ? { source: this.source(), event: this.occurrence() } : undefined,
    loader: async ({ params: { source, event } }) => {
      const { id, calendarId, startMs, modified } = event;
      return meetingDetails.parse(
        await this.plugins.calendar(source, {
          type: 'details',
          calendarId,
          occurrence: { id, startMs, modified },
        }),
      );
    },
  });
}
