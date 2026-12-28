import { translate } from '@/core/i18n';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  agendaState,
  isCalendarWrite,
  type AgendaState,
  type AgendaCommand,
  type CalendarOperation,
  type PluginDesign,
  parsePluginTemplate,
  type PluginTemplate,
  type UserPlugin,
  type PluginCommand,
  type UserPluginManifest,
} from '@fauve/shared';
import { UserPluginsPort } from '@/modules/bots/core/ports/user-plugins.port';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import { PluginChanges } from '@/modules/bots/application/services/plugin-changes';

@Injectable()
export class UserPluginsFacade {
  private readonly port = inject(UserPluginsPort);
  private readonly connection = inject(GatewayUrlPort);
  private readonly destroy = inject(DestroyRef);
  private pendingDraft?: AbortController;
  private generation = 0;
  private latest = 0;
  readonly agenda = signal<AgendaState | null>(null);
  readonly agendaError = signal('');
  private readonly loadingState = signal(true);
  readonly loading = this.loadingState.asReadonly();
  private readonly agendaLoadingState = signal(true);
  readonly agendaLoading = this.agendaLoadingState.asReadonly();
  private readonly catalogLoadingState = signal(false);
  readonly catalogLoading = this.catalogLoadingState.asReadonly();
  private agendaSequence = 0;
  async refreshAgenda() {
    const generation = this.generation;
    const seq = ++this.agendaSequence;
    this.agendaLoadingState.set(true);
    this.agendaError.set('');
    try {
      const data = agendaState.parse(await this.port.agenda());
      if (this.current(generation) && seq === this.agendaSequence) {
        if (this.agenda()?.revision !== data.revision) this.agenda.set(data);
        this.agendaError.set('');
      }
    } catch {
      if (this.current(generation) && seq === this.agendaSequence)
        this.agendaError.set(translate('Calendar unavailable. Check the gateway.'));
    } finally {
      if (this.current(generation) && seq === this.agendaSequence)
        this.agendaLoadingState.set(false);
    }
  }
  async agendaCall(cmd: AgendaCommand) {
    const generation = this.generation;
    try {
      const value = await this.port.agenda(cmd);
      if (!this.current(generation)) throw new Error(translate('Connection changed.'));
      if (cmd.type !== 'calendar' || isCalendarWrite(cmd.operation)) await this.refreshAgenda();
      return value;
    } catch (error) {
      if (this.current(generation)) void this.refreshAgenda();
      throw error;
    }
  }
  async configureAgenda(cmd: AgendaCommand) {
    if (this.busy()) return;
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.agendaCall(cmd);
    } catch {
      if (this.current(generation))
        this.error.set(translate('Could not save changes. Check the settings and try again.'));
    } finally {
      if (this.current(generation)) this.busy.set(false);
    }
  }
  readonly installed = signal<UserPlugin[]>([]);
  readonly active = computed(() => this.installed().filter((p) => p.enabled));
  readonly catalog = signal<UserPluginManifest[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  private readonly showCatalog = signal(false);
  constructor() {
    inject(PluginChanges)
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        void this.load();
        void this.refreshAgenda();
      });
    effect((onCleanup) => {
      onCleanup(() => this.cancelDraft());
      this.connection.current();
      this.connection.token();
      const catalog = this.showCatalog();
      untracked(() => {
        const generation = ++this.generation;
        this.loadingState.set(true);
        this.agendaLoadingState.set(true);
        this.catalogLoadingState.set(catalog);
        this.agenda.set(null);
        this.agendaError.set('');
        this.installed.set([]);
        this.catalog.set([]);
        this.busy.set(false);
        this.error.set('');
        this.message.set('');
        void this.connection
          .prepare()
          .then(() => {
            if (!this.current(generation)) return;
            void this.load();
            void this.refreshAgenda();
            if (catalog) void this.market();
          })
          .catch(() => {
            if (!this.current(generation)) return;
            this.loadingState.set(false);
            this.agendaLoadingState.set(false);
            this.catalogLoadingState.set(false);
            this.error.set(translate('Gateway unavailable.'));
          });
      });
    });
  }
  private current(n: number) {
    return !this.destroy.destroyed && this.generation === n;
  }
  retry() {
    this.error.set('');
    void this.load();
    void this.refreshAgenda();
  }
  private async load(cmd?: PluginCommand) {
    const generation = this.generation;
    const request = ++this.latest;
    if (!cmd) this.loadingState.set(true);
    try {
      const list = await this.port.installed(cmd);
      if (!this.current(generation)) return false;
      if (cmd || request === this.latest) this.installed.set(list);
      // The gateway announces a change before it answers it, so a read may already be on its way.
      // The next command needs this revision at once, and a new read covers what that one saw.
      if (cmd && request !== this.latest) void this.load();
      return true;
    } catch (error) {
      if (this.current(generation) && (cmd || request === this.latest))
        this.error.set(error instanceof Error ? error.message : translate('Plugins unavailable.'));
      return false;
    } finally {
      if (this.current(generation) && request === this.latest) this.loadingState.set(false);
    }
  }
  async change(cmd: PluginCommand) {
    if (this.busy()) return false;
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    const ok = await this.load(cmd);
    if (this.current(generation)) {
      this.busy.set(false);
      if (!ok) void this.load();
    }
    return ok;
  }
  private readonly isDrafting = signal(false);
  readonly drafting = this.isDrafting.asReadonly();
  cancelDraft() {
    this.pendingDraft?.abort();
    this.pendingDraft = undefined;
    this.isDrafting.set(false);
  }
  draft(idea: string, upgrade?: { pluginId: string; design: PluginDesign }) {
    return this.requestDraft((signal) => this.port.draft(idea, signal, upgrade));
  }
  async calendar(
    plugin: UserPlugin | AgendaState,
    operation: CalendarOperation,
    category?: string,
  ) {
    if (!('manifest' in plugin))
      return this.agendaCall({ type: 'calendar', revision: plugin.revision, operation, category });
    const generation = this.generation;
    const value = await this.port.calendar(plugin.manifest.id, plugin.revision, operation);
    if (!this.current(generation)) throw new Error(translate('Connection changed.'));
    return value;
  }
  draftTemplate(idea: string, template: PluginTemplate, manifest?: UserPluginManifest) {
    return this.requestDraft(async (signal) => {
      const result = await this.port.draftTemplate(
        idea,
        manifest?.id ?? 'shopping',
        template,
        signal,
      );
      const parsed = parsePluginTemplate(result, manifest);
      if (!parsed) throw new Error(translate('Invalid template.'));
      return parsed;
    });
  }
  private async requestDraft<T>(request: (signal: AbortSignal) => Promise<T>) {
    if (this.drafting()) return;
    const controller = new AbortController();
    this.pendingDraft = controller;
    this.isDrafting.set(true);
    this.error.set('');
    try {
      const result = await request(controller.signal);
      if (!controller.signal.aborted) return result;
    } catch (error) {
      if (!controller.signal.aborted)
        this.error.set(
          error instanceof Error && 'code' in error && error.code === 'plugin_error'
            ? error.message
            : translate('Suggestion unavailable. Check your connection or switch to manual mode.'),
        );
    } finally {
      if (this.pendingDraft === controller) {
        this.isDrafting.set(false);
        this.pendingDraft = undefined;
      }
    }
    return undefined;
  }
  browse() {
    this.showCatalog.set(true);
  }
  async market(publish?: UserPlugin) {
    if (this.busy()) return;
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    try {
      this.catalogLoadingState.set(true);
      const manifests = await this.port.catalog(
        publish ? { pluginId: publish.manifest.id, revision: publish.revision } : undefined,
      );
      if (!this.current(generation)) return;
      this.catalog.set(manifests);
      if (publish) this.message.set(translate('Plugin published to the shared catalog.'));
    } catch (error) {
      if (this.current(generation))
        this.error.set(error instanceof Error ? error.message : translate('Catalog unavailable.'));
    } finally {
      if (this.current(generation)) {
        this.busy.set(false);
        this.catalogLoadingState.set(false);
      }
    }
  }
}
