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
  viewChild,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { GatewayConnection } from '@/connection/gateway-connection';
import { UpdatePrompt } from '@/update-prompt.component';
import { HostUpdateService } from '@/core/host-update';
import { UpdateCheck } from '@/core/update-check';

@Component({
  selector: 'fauve-host-update',
  imports: [Vignette, RouterLink, NgTemplateOutlet, UpdatePrompt],
  templateUrl: './host-update.component.html',
  styleUrl: './host-update.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HostUpdateCard {
  protected readonly tr = translate;

  readonly home = input(false);
  readonly compact = input(false);
  readonly serverName = input('');
  readonly host = inject(HostUpdateService);
  readonly update = inject(UpdateCheck);
  private readonly card = viewChild<ElementRef<HTMLElement>>('card');
  private readonly connection = inject(GatewayConnection);
  protected readonly restartWarning = computed(() => {
    const active = this.connection
      .connections()
      .find((entry) => entry.id === this.connection.activeId());
    return translate(
      'Restarting {0} briefly disconnects everyone.',
      active?.name.trim() || translate('this server'),
    );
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
}
