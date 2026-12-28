import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { UpdateCheck } from '@/core/update-check';

@Component({
  selector: 'fauve-update-badge',
  templateUrl: './update-badge.component.html',
  styleUrl: './update-badge.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UpdateBadge {
  protected readonly tr = translate;

  private readonly update = inject(UpdateCheck);
  readonly available = this.update.available;
  readonly latest = this.update.latest;

  constructor() {
    this.update.start();
  }

  open(): void {
    this.update.reload();
  }
}
