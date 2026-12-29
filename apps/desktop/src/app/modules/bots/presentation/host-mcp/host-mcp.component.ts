import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject } from '@angular/core';
import { HostMcpFacade } from '@/modules/bots/application/facades/host-mcp.facade';

const refreshMs = 15_000;

@Component({
  selector: 'fauve-host-mcp',
  templateUrl: './host-mcp.component.html',
  styleUrl: './host-mcp.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HostMcpPanel {
  protected readonly tr = translate;

  private readonly facade = inject(HostMcpFacade);
  readonly rows = computed(() =>
    this.facade.servers().map((server) => {
      const state = server.state === 'up' ? 'up' : 'down';
      const tip =
        server.detail === ''
          ? `${server.name} is ${state}`
          : `${server.name} is ${state}: ${server.detail}`;
      return { name: server.name, up: server.state === 'up', tip };
    }),
  );

  constructor() {
    this.facade.load();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        this.facade.load();
      }
    }, refreshMs);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
