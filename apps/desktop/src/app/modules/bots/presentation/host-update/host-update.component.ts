import { translate } from '@/core/i18n';
import { Vignette } from '../atelier/vignette.component';
import { NgTemplateOutlet } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { GatewayConnection } from '@/connection/gateway-connection';
import { HostUpdateService } from '@/core/host-update';
import { UpdateCheck } from '@/core/update-check';

@Component({
  selector: 'fauve-host-update',
  imports: [Vignette, RouterLink, NgTemplateOutlet],
  templateUrl: './host-update.component.html',
  styleUrl: './host-update.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HostUpdateCard {
  protected readonly tr = translate;

  readonly compact = input(false);
  readonly serverName = input('');
  readonly host = inject(HostUpdateService);
  readonly update = inject(UpdateCheck);
  private readonly connection = inject(GatewayConnection);
  private readonly card = viewChild<ElementRef<HTMLElement>>('card');
  private readonly dismissed = signal('');
  private readonly key = computed(
    () =>
      `fauve.updateLater.${this.connection.activeId()}.${this.update.latest()}.${this.update.appVersion}`,
  );
  readonly hidden = computed(() => {
    const key = this.key();
    if (this.dismissed() === key) return true;
    try {
      return sessionStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });

  constructor() {
    void this.host.load();
    if (inject(ActivatedRoute).snapshot.fragment === 'gateway-update') {
      const follow = afterRenderEffect(() => {
        const card = this.card()?.nativeElement;
        if (card) {
          card.focus({ preventScroll: true });
          follow.destroy();
        }
      });
    }
  }

  later(): void {
    this.dismissed.set(this.key());
    try {
      sessionStorage.setItem(this.key(), '1');
    } catch {
      // The banner stays dismissed until this view closes.
    }
  }
}
