import { translate } from '@/core/i18n';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { BotContext } from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextGaugeStore } from '@/modules/bots/application/store/context-gauge.store';
import { ContextGaugeUseCase } from '@/modules/bots/application/use-cases/context-gauge.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { Untracked } from '@/modules/bots/application/store/untracked';

@Injectable()
export class ContextGaugeFacade {
  readonly store = inject(ContextGaugeStore);
  private readonly bots = inject(BotsFacade);
  private readonly useCase = inject(ContextGaugeUseCase);
  private readonly errorState = signal<string | null>(null);
  private readonly requesting = signal(false);
  private ticket = 0;

  readonly context = computed(() => {
    const botId = this.bots.selectedBotId();
    return botId === null ? null : (this.store.get('GAUGES')().data?.entities[botId] ?? null);
  });
  readonly error = this.errorState.asReadonly();
  readonly compacting = computed(() => this.requesting() || this.context()?.compacting === true);

  constructor() {
    effect(() => {
      const botId = this.bots.selectedBotId();
      const working = this.bots.openTurns().length > 0;
      if (botId !== null && !working) {
        untracked(() => this.load(botId));
      }
    });
  }

  @Untracked()
  load(botId: string): void {
    const ticket = ++this.ticket;
    this.useCase.read(botId).subscribe({
      next: (context) => {
        if (ticket === this.ticket) {
          this.apply(botId, context);
        }
      },
      error: () => undefined,
    });
  }

  @Untracked()
  apply(botId: string, context: BotContext): void {
    this.store.updateKeyedOne('GAUGES', botId, context);
  }

  @Untracked()
  compact(): void {
    const botId = this.bots.selectedBotId();
    if (botId === null || this.compacting()) {
      return;
    }
    this.errorState.set(null);
    this.requesting.set(true);
    this.useCase.compact(botId).subscribe({
      next: (context) => {
        this.requesting.set(false);
        this.apply(botId, context);
      },
      error: (error: unknown) => {
        this.requesting.set(false);
        this.errorState.set(
          error instanceof GatewayRequestError || error instanceof Error
            ? error.message
            : translate('Could not compact the context'),
        );
      },
    });
  }
}
