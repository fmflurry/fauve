import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { untracked } from '@angular/core';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ComputerControlFacade } from '@/modules/bots/application/facades/computer-control.facade';
import { ComputerControlUseCase } from '@/modules/bots/application/use-cases/computer-control.use-case';
import { ComputerControlPort } from '@/modules/bots/core/ports/computer-control.port';
import { ComputerControlGatewayAdapter } from '@/modules/bots/infrastructure/adapters/computer-control-gateway.adapter';

@Component({
  selector: 'fauve-machine-control-banner',
  templateUrl: './machine-control-banner.component.html',
  styleUrl: './machine-control-banner.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    ComputerControlFacade,
    ComputerControlUseCase,
    { provide: ComputerControlPort, useClass: ComputerControlGatewayAdapter },
  ],
})
export class MachineControlBanner {
  protected readonly tr = translate;

  private readonly facade = inject(ComputerControlFacade);
  private readonly bots = inject(BotsFacade);
  readonly botIds = input.required<readonly string[]>();

  protected readonly banners = computed(() => {
    const names = new Map(this.bots.bots().map((bot) => [bot.id, bot.name]));
    return this.facade
      .banners(this.botIds())
      .map((banner) => ({ ...banner, golem: names.get(banner.botId) ?? translate('The golem') }));
  });

  constructor() {
    effect(() => {
      const ids = this.botIds();
      untracked(() => {
        for (const id of ids) {
          this.facade.load(id);
        }
      });
    });
  }

  protected stop(botId: string): void {
    this.facade.stop(botId);
  }
}
