import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  output,
  type OnInit,
} from '@angular/core';
import { AgentSetup } from './agent-setup.component';
import { SetupProviders } from './setup-providers';

/** Outside the installation wizard, account checks live only as long as this panel. */
@Component({
  selector: 'fauve-agent-connections',
  providers: [SetupProviders],
  imports: [AgentSetup],
  template: `
    <fauve-agent-setup [mode]="mode()" (saved)="closed.emit()" (later)="closed.emit()" />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentConnections implements OnInit {
  readonly mode = input.required<'companion' | 'settings'>();
  readonly closed = output<void>();
  private readonly providers = inject(SetupProviders);

  ngOnInit(): void {
    if (this.mode() === 'settings') void this.providers.check();
    else this.providers.retry();
  }
}
