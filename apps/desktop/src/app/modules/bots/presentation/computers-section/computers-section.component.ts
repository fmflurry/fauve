import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import type { ComputerView } from '@fauve/shared';
import { ComputersFacade } from '@/modules/bots/application/facades/computers.facade';
import { ComputerAgent } from '@/modules/bots/application/services/computer-agent';
import type { ComputerPermission } from '@/modules/bots/core/ports/computers.port';
import { canControl, computerState } from '@/modules/bots/core/rules/computer-use';

import { ComputerViewer } from './computer-viewer.component';

@Component({
  imports: [ComputerViewer],
  selector: 'fauve-computers-section',
  templateUrl: './computers-section.component.html',
  styleUrl: './computers-section.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ComputersSection implements OnInit {
  protected readonly tr = translate;

  private readonly agent = inject(ComputerAgent);
  private readonly facade = inject(ComputersFacade);

  readonly available = this.agent.available;
  readonly enabled = this.agent.enabled;
  readonly status = this.agent.status;
  readonly problem = this.agent.problem;
  readonly lastAction = this.agent.lastAction;
  readonly ownId = this.agent.id;

  readonly computers = this.facade.computers;
  readonly loading = this.facade.loading;
  readonly error = this.facade.error;
  readonly selected = this.facade.selected;
  readonly asking = signal<ComputerPermission | null>(null);
  readonly missing = computed(() => {
    const status = this.status();
    return status === null
      ? []
      : [
          {
            kind: 'screenRecording' as const,
            label: 'Screen Recording',
            granted: status.screenRecording,
          },
          { kind: 'accessibility' as const, label: 'Accessibility', granted: status.accessibility },
        ];
  });

  ngOnInit(): void {
    void this.agent.refreshStatus();
    this.facade.load();
  }

  stateOf(computer: ComputerView): string {
    return computerState(computer);
  }

  controllable(computer: ComputerView): boolean {
    return canControl(computer);
  }

  onEnabled(event: Event): void {
    this.agent.setEnabled((event.target as HTMLInputElement).checked);
  }

  async ask(kind: ComputerPermission): Promise<void> {
    this.asking.set(kind);
    try {
      await this.agent.requestPermission(kind);
    } finally {
      this.asking.set(null);
    }
  }

  refresh(): void {
    this.facade.load();
  }

  open(computer: ComputerView): void {
    this.facade.open(computer.id);
  }
}
