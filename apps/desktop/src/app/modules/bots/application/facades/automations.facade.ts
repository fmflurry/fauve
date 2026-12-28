import { translate } from '@/core/i18n';
import { DOCUMENT, inject, Injectable, signal, effect, untracked } from '@angular/core';
import {
  EMPTY,
  Subject,
  fromEvent,
  merge,
  interval,
  catchError,
  filter,
  map,
  pairwise,
  startWith,
  switchMap,
} from 'rxjs';
import { toObservable } from '@angular/core/rxjs-interop';
import type { AutomationDecision, AutomationView } from '@fauve/shared';
import { GatewayConnection } from '@/connection/gateway-connection';
import { InsightUseCase } from '../use-cases/insight.use-case';
import { BotsFacade } from './bots.facade';
import { CompanionFacade } from './companion.facade';

@Injectable()
export class AutomationsFacade {
  private readonly commands = new Subject<AutomationDecision | undefined>();
  readonly view = signal<AutomationView | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  constructor() {
    const api = inject(InsightUseCase),
      mascot = inject(CompanionFacade),
      gateway = inject(GatewayConnection),
      document = inject(DOCUMENT);
    const turns = toObservable(inject(BotsFacade).turnIds);
    effect((cleanup) => {
      const id = mascot.id();
      gateway.activeId();
      gateway.token();
      this.view.set(null);
      this.busy.set(false);
      this.error.set('');
      if (!id) return;
      const refresh = merge(
        interval(120000),
        fromEvent(document, 'visibilitychange'),
        turns.pipe(
          pairwise(),
          filter(([a, b]) => a.has(id) && !b.has(id)),
        ),
      ).pipe(
        filter(() => !this.busy() && document.visibilityState === 'visible'),
        map(() => undefined),
      );
      const sub = untracked(() =>
        merge(refresh, this.commands)
          .pipe(
            startWith(undefined),
            switchMap((cmd) =>
              api.automations(id, cmd).pipe(
                catchError(() => {
                  this.busy.set(false);
                  if (cmd)
                    this.error.set(
                      translate('Could not save. Refresh and check the instructions and schedule.'),
                    );
                  else this.view.set(null);
                  return EMPTY;
                }),
              ),
            ),
          )
          .subscribe((data) => {
            this.view.set(data.owner === id ? data : null);
            this.busy.set(false);
            this.error.set('');
          }),
      );
      cleanup(() => sub.unsubscribe());
    });
  }
  request(cmd?: AutomationDecision) {
    if (!this.busy()) {
      this.busy.set(!!cmd);
      this.commands.next(cmd);
    }
  }
}
