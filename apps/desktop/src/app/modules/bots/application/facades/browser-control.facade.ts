import { translate } from '@/core/i18n';
import { Injectable, computed, inject } from '@angular/core';
import { Loading, syncToKeyedStore } from 'flurryx';
import { catchError, tap, throwError, type Observable } from 'rxjs';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { BrowserControlStore } from '@/modules/bots/application/store/browser-control.store';
import { Untracked } from '@/modules/bots/application/store/untracked';
import { LoadBotContextUseCase } from '@/modules/bots/application/use-cases/load-bot-context.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';

@Injectable()
export class BrowserControlFacade {
  readonly store = inject(BrowserControlStore);
  private readonly useCase = inject(LoadBotContextUseCase);
  private readonly bots = inject(BotsFacade);
  private readonly screen = inject(FullscreenPort);
  private readonly phases = computed(() => this.store.get('PHASES')().data);

  readonly shown = computed(() => this.store.get('SHOWN')().data ?? null);

  phase(botId: string): string | null {
    return this.bots.browserPhaseFor(botId) ?? this.phases()?.[botId]?.data ?? null;
  }

  changing(botId: string): boolean {
    return this.phases()?.[botId]?.isLoading === true;
  }

  error(botId: string): string | null {
    const errors = this.phases()?.[botId]?.errors;
    return errors !== undefined && errors.length > 0
      ? (errors[0]?.message ?? translate('Could not take the browser over'))
      : null;
  }

  @Untracked()
  @Loading('PHASES', (facade: BrowserControlFacade) => facade.store)
  takeControl(botId: string): void {
    this.screen.enter();
    this.store.update('SHOWN', { data: botId });
    this.useCase
      .takeover(botId)
      .pipe(
        catchError((error: unknown) =>
          error instanceof GatewayRequestError && error.code === 'browser_closed'
            ? this.useCase.open(botId)
            : throwError(() => error),
        ),
        this.note(botId),
        syncToKeyedStore(this.store, 'PHASES', botId),
      )
      .subscribe({
        error: () => {
          this.leave();
          this.screen.exit();
        },
      });
  }

  @Untracked()
  show(botId: string): void {
    this.screen.enter();
    this.store.update('SHOWN', { data: botId });
  }

  @Untracked()
  leave(): void {
    this.store.clear('SHOWN');
  }

  @Untracked()
  @Loading('PHASES', (facade: BrowserControlFacade) => facade.store)
  release(botId: string): void {
    if (this.shown() === botId) {
      this.leave();
    }
    this.useCase
      .release(botId)
      .pipe(this.note(botId), syncToKeyedStore(this.store, 'PHASES', botId))
      .subscribe({ error: () => undefined });
  }

  private note(botId: string): (source: Observable<string>) => Observable<string> {
    return tap((phase: string) => this.bots.noteBrowserPhase(botId, phase));
  }
}
