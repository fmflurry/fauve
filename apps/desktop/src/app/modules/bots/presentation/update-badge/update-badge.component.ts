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
  protected readonly clientCheck = computed(
    () =>
      (this.desktop.standalone() || this.desktop.enabled() === true) &&
      !this.desktop.clientCurrent() &&
      this.update.freshness() === 'update-app',
  );
  // A page that is still old after its reload needs the server update instead.
  protected readonly appPrompt = computed(() => {
    const freshness = this.update.freshness();
    return (
      freshness !== 'current' &&
      !this.update.deferred() &&
      !this.desktop.clientCurrent() &&
      !(freshness === 'rebuild-host' && this.update.serverBehind())
    );
  });
  private readonly router = inject(Router);
  readonly available = this.update.available;
  readonly latest = this.update.latest;

  constructor() {
    this.update.start();
  }

  open(): void {
    if (this.available()) {
      this.update.reload();
    } else if (this.update.freshness() !== 'current') {
      if (this.clientCheck()) void this.desktop.check();
      void this.router.navigateByUrl('/settings?section=general#app-version');
    }
  }
}
