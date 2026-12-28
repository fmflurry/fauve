import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { mascotAppearance, type Bot, type ChannelSummary } from '@fauve/shared';
import { channelStateLabel } from '@/modules/bots/core/rules/channel-view';
import { messageTime } from '@/modules/bots/core/rules/row-time';
import { GolemPortrait } from '@/modules/bots/presentation/golem-portrait/golem-portrait.component';

const facesMax = 5;

/** The channels as round tables: who sits at each, who leads it, and whether they are at work. */
@Component({
  selector: 'fauve-channel-shelf',
  imports: [GolemPortrait, RouterLink],
  template: `
    <header class="top">
      <h1>{{ tr('Channels') }}</h1>
      <ng-content />
    </header>
    @if (total() > 0 && tiles().length === 0) {
      <p class="none">{{ tr('No channel in focus.') }}</p>
    }
    <ul>
      @for (tile of tiles(); track tile.channel.id) {
        <li>
          <a
            class="tile"
            [class.archived]="tile.channel.state === 'archived'"
            [routerLink]="['/channels', tile.channel.id]"
            [style.--tint]="tile.color"
          >
            <span class="table" aria-hidden="true">
              @for (golem of tile.golems; track golem.id) {
                <fauve-golem-portrait
                  [botId]="golem.id"
                  [appearance]="golem.appearance"
                  [busy]="golem.busy"
                />
              }
            </span>
            <strong>{{ tile.channel.title }}</strong>
            <span class="who">{{ tile.who }}</span>
            <span class="foot">
              <span class="state" [class.running]="tile.channel.running">{{ tile.state }}</span>
              @if (tile.channel.project) {
                <span>{{ tr('Project') }}</span>
              }
              <time>{{ tile.when }}</time>
            </span>
          </a>
          <button
            type="button"
            class="icon remove"
            aria-haspopup="dialog"
            [title]="tr('Delete channel')"
            [attr.aria-label]="tr('Delete channel {0}', tile.channel.title)"
            [disabled]="busy()"
            (click)="removed.emit(tile.channel)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 6.5h16M9.5 6.5V4h5v2.5M6 6.5l1 13.5h10l1-13.5M10.5 10.5v6m3-6v6" />
            </svg>
          </button>
        </li>
      }
      <li>
        <button type="button" class="tile fresh" (click)="created.emit()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          {{ tr('New channel') }}
        </button>
      </li>
    </ul>
  `,
  styleUrls: ['./shelf.css', './channel-shelf.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelShelf {
  protected readonly tr = translate;

  readonly channels = input.required<readonly ChannelSummary[]>();
  readonly total = input.required<number>();
  readonly golems = input.required<readonly Bot[]>();
  readonly busy = input(false);
  readonly created = output();
  readonly removed = output<ChannelSummary>();

  protected readonly tiles = computed(() => {
    const golems = new Map(this.golems().map((golem) => [golem.id, golem]));
    return this.channels().map((channel) => {
      const seats = [
        ...(channel.bearerId === null ? [] : [channel.bearerId]),
        ...channel.participants.filter((id) => id !== channel.bearerId),
      ].flatMap((id) => golems.get(id) ?? []);
      const lead = seats.find((golem) => golem.id === channel.bearerId) ?? null;
      const working = new Set(channel.working.map((worker) => worker.botId));
      return {
        channel,
        golems: seats
          .slice(0, facesMax)
          .map(({ id, appearance }) => ({ id, appearance, busy: working.has(id) })),
        color: mascotAppearance(lead?.id ?? channel.id, lead?.appearance).eyes,
        who:
          seats.length === 0
            ? translate('Nobody yet')
            : seats.map((golem) => golem.name).join(', '),
        state: channelStateLabel(channel),
        when: messageTime(channel.updatedAt, new Date()),
      };
    });
  });
}
