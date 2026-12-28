import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivityFacade } from '@/modules/bots/application/facades/activity.facade';
import { ActivityUseCase } from '@/modules/bots/application/use-cases/activity.use-case';
import { ActivityPort } from '@/modules/bots/core/ports/activity.port';
import { counterText } from '@/modules/bots/core/rules/activity-view';
import { ActivityGatewayAdapter } from '@/modules/bots/infrastructure/adapters/activity-gateway.adapter';
import { ActivityDialog } from '@/modules/bots/presentation/activity-dialog/activity-dialog.component';

@Component({
  selector: 'fauve-activity-entry',
  imports: [ActivityDialog],
  templateUrl: './activity-entry.component.html',
  styleUrl: './activity-entry.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    ActivityFacade,
    ActivityUseCase,
    { provide: ActivityPort, useClass: ActivityGatewayAdapter },
  ],
})
export class ActivityEntry {
  private readonly facade = inject(ActivityFacade);
  readonly known = this.facade.known;
  readonly open = signal(false);
  readonly count = computed(() => this.facade.running(null));
  readonly counter = computed(() => counterText(this.count()));
  readonly working = this.facade.working;
  readonly label = computed(() =>
    this.count() === 0 ? translate('Activity') : translate('Activity, {0} running', this.count()),
  );
}
