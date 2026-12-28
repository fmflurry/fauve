import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ActivityFacade } from '@/modules/bots/application/facades/activity.facade';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ActivityUseCase } from '@/modules/bots/application/use-cases/activity.use-case';
import { badgeLabel, badgeText, counterText } from '@/modules/bots/core/rules/activity-view';
import { ActivityPort } from '@/modules/bots/core/ports/activity.port';
import { ActivityGatewayAdapter } from '@/modules/bots/infrastructure/adapters/activity-gateway.adapter';
import { ActivityDialog } from '@/modules/bots/presentation/activity-dialog/activity-dialog.component';

@Component({
  selector: 'fauve-activity-badge',
  imports: [ActivityDialog],
  templateUrl: './activity-badge.component.html',
  styleUrl: './activity-badge.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    ActivityFacade,
    ActivityUseCase,
    { provide: ActivityPort, useClass: ActivityGatewayAdapter },
  ],
})
export class ActivityBadge {
  private readonly facade = inject(ActivityFacade);
  private readonly bots = inject(BotsFacade);
  readonly botIds = input.required<readonly string[]>();
  readonly compact = input(false);

  readonly open = signal(false);
  readonly count = computed(() => this.facade.running(this.botIds()));
  readonly text = computed(() =>
    this.compact() ? counterText(this.count()) : badgeText(this.count()),
  );
  readonly label = computed(() => {
    const ids = this.botIds();
    const name =
      ids.length === 1 ? (this.bots.bots().find((bot) => bot.id === ids[0])?.name ?? null) : null;
    return badgeLabel(this.count(), name);
  });
}
