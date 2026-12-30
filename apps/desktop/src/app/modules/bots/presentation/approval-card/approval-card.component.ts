import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { WorkActor } from '../working-row/work-actor.component';
import type { Approval, ApprovalDecisionName, BotAppearance } from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { approvalView } from '@/modules/bots/presentation/approval-card/approval-view';

@Component({
  imports: [WorkActor],
  selector: 'fauve-approval-card',
  templateUrl: './approval-card.component.html',
  styleUrl: './approval-card.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ApprovalCard {
  protected readonly tr = translate;

  private readonly facade = inject(BotsFacade);

  readonly appearance = input<BotAppearance | null>(null);
  readonly showActor = input(true);
  readonly approval = input.required<Approval>();
  readonly details = computed(() => approvalView(this.approval()));
  readonly held = this.facade.decisionsHeld;
  readonly deciding = computed(() => this.facade.decidingIds?.().has(this.approval().id) === true);
  readonly disabled = computed(() => this.held() || this.deciding());

  decide(decision: ApprovalDecisionName): void {
    this.facade.decide(this.approval().id, decision);
  }
}
