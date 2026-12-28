import { translate } from '@/core/i18n';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { defaultAgents, type ProviderUsage } from '@fauve/shared';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ProviderSignInFacade } from '@/modules/bots/application/facades/provider-sign-in.facade';
import { ServerSettingsFacade } from '@/modules/bots/application/facades/server-settings.facade';
import { AgentSignInUseCase } from '@/modules/bots/application/use-cases/agent-sign-in.use-case';
import { LoadProviderUsageUseCase } from '@/modules/bots/application/use-cases/load-provider-usage.use-case';
import { ListAgentsUseCase } from '@/modules/bots/application/use-cases/list-agents.use-case';
import { agentRows } from '@/modules/bots/core/rules/agent-rows';

@Injectable()
export class SetupProviders {
  private readonly connection = inject(GatewayConnection);
  private readonly settings = inject(ServerSettingsFacade);
  private readonly usage = inject(LoadProviderUsageUseCase);
  private readonly agents = inject(ListAgentsUseCase);
  private readonly keys = inject(AgentSignInUseCase);
  private readonly destroy = inject(DestroyRef);
  private readonly accounts = signal<ProviderUsage[]>([]);
  private readonly gateway = signal<string | null>(null);
  private readonly selection = signal<string | null>(null);

  readonly login = inject(ProviderSignInFacade);
  readonly checking = signal(false);
  readonly savingKey = signal(false);
  readonly error = signal('');
  readonly busy = computed(
    () =>
      this.checking() || this.savingKey() || !!this.login.signIn() || !!this.settings.installing(),
  );
  readonly rows = computed(() =>
    agentRows(this.settings.agents(), this.settings.versions()).flatMap((row) => {
      const id = defaultAgents.find((candidate) => candidate === row.id);
      if (!id) return [];
      const account = this.accounts().find((entry) => entry.id === id);
      const connected = row.state !== 'missing' && (account?.signedIn ?? account?.state === 'ok');
      return [{ ...row, id, account, connected }];
    }),
  );
  readonly connected = computed(() => this.rows().filter((row) => row.connected));
  readonly defaultAgent = computed(() => this.settings.settings()?.defaultAgent);
  readonly chosen = computed(() => {
    const id = this.selection() ?? this.defaultAgent();
    return this.connected().find((row) => row.id === id) ?? this.connected()[0];
  });
  readonly switched = computed(
    () => this.gateway() !== null && this.gateway() !== this.connection.activeId(),
  );
  readonly ready = computed(
    () =>
      !!this.chosen() &&
      !!this.settings.settings() &&
      !this.busy() &&
      this.gateway() !== null &&
      !this.switched(),
  );

  constructor() {
    this.login.signedIn.pipe(takeUntilDestroyed()).subscribe(() => void this.check());
    effect(() => {
      if (this.gateway() && this.settings.installResult()?.ok) untracked(() => void this.check());
    });
    this.destroy.onDestroy(() => {
      if (this.gateway() && !this.switched()) this.login.cancel();
    });
  }

  choose(id: string): void {
    if (this.connected().some((row) => row.id === id)) this.selection.set(id);
  }

  async check(): Promise<void> {
    const gateway = this.connection.activeId();
    if (!gateway || this.checking() || this.switched()) return;
    this.gateway.set(gateway);
    this.error.set('');
    this.checking.set(true);
    try {
      const accounts = await firstValueFrom(this.usage.execute(true));
      if (this.destroy.destroyed || gateway !== this.connection.activeId()) return;
      const previous = this.chosen()?.id;
      this.accounts.set(accounts);
      // Connecting another account must not silently change the first choice.
      if (previous) this.choose(previous);
    } catch {
      this.accounts.set([]);
      this.error.set(translate('Could not check the accounts on this gateway. Try again.'));
    } finally {
      this.checking.set(false);
    }
  }

  install(id: string): void {
    if (this.busy() || this.switched()) return;
    // Installing a CLI that is already signed in may reorder the connected rows.
    const chosen = this.chosen();
    if (chosen) this.selection.set(chosen.id);
    this.settings.installAgent(id);
  }

  retry(): void {
    if (this.busy()) return;
    const chosen = this.chosen();
    if (chosen) this.selection.set(chosen.id);
    this.settings.load();
    void this.check();
  }

  async submitKey(field: HTMLInputElement): Promise<void> {
    const key = field.value.trim();
    if (!key || this.busy() || this.switched()) return;
    field.value = '';
    this.savingKey.set(true);
    this.error.set('');
    try {
      await firstValueFrom(this.keys.signIn('opencode', 'opencode-go', key));
      await this.check();
    } catch {
      this.error.set(
        translate('OpenCode could not save the key. Check your OpenCode Go key and try again.'),
      );
    } finally {
      this.savingKey.set(false);
    }
  }

  async verifyDefault(): Promise<boolean> {
    const id = this.defaultAgent();
    if (!this.ready() || !id || this.chosen()?.id !== id) return false;
    try {
      const [agents] = await Promise.all([firstValueFrom(this.agents.execute()), this.check()]);
      if (
        agents.some((agent) => agent.id === id && agent.installed) &&
        this.ready() &&
        this.chosen()?.id === id
      )
        return true;
      this.settings.load();
    } catch {
      this.accounts.set([]);
    }
    this.error.set(
      translate(
        'The gateway could not confirm your default provider. Check the connection or choose another provider.',
      ),
    );
    return false;
  }
}
