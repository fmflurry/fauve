import { translate } from '@/core/i18n';
import { DOCUMENT, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  EMPTY,
  Subject,
  catchError,
  filter,
  fromEvent,
  interval,
  map,
  pairwise,
  merge,
  startWith,
  switchMap,
} from 'rxjs';
import type { FollowUpCommand, FollowUpView } from '@fauve/shared';
import { toObservable } from '@angular/core/rxjs-interop';
import { BotsFacade } from './bots.facade';
import { GatewayConnection } from '@/connection/gateway-connection';
import { InsightUseCase } from '@/modules/bots/application/use-cases/insight.use-case';

@Injectable()
export class FollowUpsFacade {
  private readonly gateway = inject(GatewayConnection);
  private readonly api = inject(InsightUseCase);
  private readonly document = inject(DOCUMENT);
  private readonly requests = new Subject<FollowUpCommand | undefined>();
  readonly view = signal<FollowUpView | null>(null);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly rows = computed(() => {
    const data = this.view();
    if (!data) return [];
    const names = new Map(data.chats.map((chat) => [chat.id, chat.name]));
    return data.items.map((item) => ({
      ...item,
      name: names.get(item.botId),
      closed: ['dismissed', 'done', 'automated'].includes(item.status),
      asleep: !!item.snoozedUntil && item.snoozedUntil > data.today,
      when: item.due === data.today ? translate('Today') : item.due,
    }));
  });
  readonly today = computed(() =>
    this.rows()
      .filter((i) => !i.closed && !i.asleep)
      .slice(0, 3),
  );

  constructor() {
    const bots = inject(BotsFacade);
    const finished = toObservable(bots.turns).pipe(
      pairwise(),
      filter(([before, after]) =>
        [...before].some(([id, turns]) => turns.length > (after.get(id)?.length ?? 0)),
      ),
    );
    effect((cleanup) => {
      this.gateway.activeId();
      this.gateway.token();
      this.view.set(null);
      this.error.set('');
      this.saving.set(false);
      const refresh = merge(
        finished,
        interval(60000),
        fromEvent(this.document, 'visibilitychange'),
      ).pipe(
        filter(() => !this.saving() && this.document.visibilityState !== 'hidden'),
        map(() => undefined),
      );
      const sub = untracked(() =>
        merge(refresh, this.requests)
          .pipe(
            startWith(undefined),
            switchMap((command) =>
              this.api.followUps(command).pipe(
                catchError(() => {
                  this.saving.set(false);
                  if (command)
                    this.error.set(translate('Couldn’t save. Refresh and check your changes.'));
                  else this.view.set(null);
                  return EMPTY;
                }),
              ),
            ),
          )
          .subscribe((view) => {
            this.saving.set(false);
            this.view.set(view);
            this.error.set('');
          }),
      );
      cleanup(() => sub.unsubscribe());
    });
  }

  request(command?: FollowUpCommand) {
    if (this.saving()) return;
    this.saving.set(!!command);
    this.requests.next(command);
  }
}
