import { translate } from '@/core/i18n';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { Router } from '@angular/router';
import { isTauriRuntime } from '@/connection/gateway-connection';
import { DesktopUpdates } from '@/core/desktop-updates';
import { UpdatePrompt } from '@/update-prompt.component';
import { HostUpdateCard } from '../host-update/host-update.component';
import { UpdateCheck } from '@/core/update-check';

@Component({
  selector: 'fauve-update-badge',
  imports: [HostUpdateCard, UpdatePrompt],
  templateUrl: './update-badge.component.html',
  styleUrl: './update-badge.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UpdateBadge {
  protected readonly tr = translate;

  readonly home = input(false, { transform: booleanAttribute });
  protected readonly update = inject(UpdateCheck);
  protected readonly desktop = inject(DesktopUpdates);
  protected readonly manual = computed(
    () => isTauriRuntime() || this.update.freshness() === 'rebuild-host',
  );
  private readonly router = inject(Router);
  readonly available = this.update.available;
  readonly latest = this.update.latest;

  constructor() {
    this.update.start();
  }

  open(): void {
    if (this.manual()) {
      void this.router.navigateByUrl('/settings');
      return;
    }
    this.update.reload();
  }
}
