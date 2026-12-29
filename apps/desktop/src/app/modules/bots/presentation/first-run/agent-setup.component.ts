import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { HostSetup } from '@/connection/host-setup';
import { openExternal } from '@/context-menu/clipboard';
import { translate } from '@/core/i18n';
import { ServerSettingsFacade } from '@/modules/bots/application/facades/server-settings.facade';
import { installProgress, type AgentRow } from '@/modules/bots/core/rules/agent-rows';
import { HarnessLogo } from '../harness-logo.directive';
import { HostSignIn } from '../host-sign-in/host-sign-in.component';
import { SetupProviders } from './setup-providers';
import { Workshop, capsuleColor } from './workshop.component';

@Component({
  selector: 'fauve-agent-setup',
  imports: [HarnessLogo, HostSignIn, Workshop],
  templateUrl: './agent-setup.component.html',
  styleUrls: ['./setup-controls.css', './first-run.agents.css', './agent-setup.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentSetup {
  protected readonly tr = translate;
  readonly mode = input.required<'installation' | 'companion' | 'settings'>();
  readonly saved = output<void>();
  readonly later = output<void>();
  readonly reconnect = output<void>();
  private readonly host = inject(HostSetup);
  private readonly settings = inject(ServerSettingsFacade);
  private readonly destroy = inject(DestroyRef);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  readonly providers = inject(SetupProviders);
  readonly agentsError = this.settings.error;
  readonly installing = this.settings.installing;
  readonly installResult = this.settings.installResult;
  readonly saving = signal(false);
  readonly crystal = computed(() =>
    capsuleColor(
      this.providers
        .rows()
        .findIndex((r) => r.id === (this.installing() ?? this.providers.chosen()?.id)),
    ),
  );

  constructor() {
    afterNextRender(() =>
      this.heading().nativeElement.focus({ preventScroll: this.mode() !== 'settings' }),
    );
  }

  progressFor(row: AgentRow): string {
    return installProgress(row.label, row.method, 'install');
  }

  readonly codexPending = signal(false);
  readonly codexManual = signal(false);

  async signInCodex(): Promise<void> {
    if (this.codexPending() || this.providers.busy()) return;
    this.codexPending.set(true);
    this.codexManual.set(false);
    try {
      await this.host.signInCodex();
      if (!this.destroy.destroyed && !this.providers.busy()) {
        await this.providers.check();
      }
    } catch {
      this.codexManual.set(true);
    } finally {
      this.codexPending.set(false);
    }
  }

  openKeyPage(event: Event): void {
    event.preventDefault();
    void openExternal('https://opencode.ai/go').catch(() =>
      this.providers.error.set(
        translate('Open https://opencode.ai/go in your browser to get a key.'),
      ),
    );
  }

  save(): void {
    const agent = this.providers.chosen()?.id;
    if (!agent || !this.providers.ready() || this.saving()) return;
    if (this.providers.defaultAgent() === agent) return this.saved.emit();
    this.saving.set(true);
    this.settings.update(
      { defaultAgent: agent },
      () => {
        this.saving.set(false);
        this.providers.error.set(translate('Could not save your default provider. Try again.'));
      },
      () => {
        this.saving.set(false);
        if (!this.destroy.destroyed && !this.providers.switched()) this.saved.emit();
      },
    );
  }
}
