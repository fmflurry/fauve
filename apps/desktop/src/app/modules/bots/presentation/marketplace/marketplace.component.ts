import { translate } from '@/core/i18n';
import { PluginMarket } from '../user-plugins/plugin-market.component';
import { Vignette } from '../atelier/vignette.component';
import { mcpPresets } from './mcp-presets';
import { TemplateCatalogFacade } from '@/modules/bots/application/facades/template-catalog.facade';
import { templateCatalogProviders } from '@/modules/bots/template-catalog.providers';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  golemTemplates,
  exportTemplate,
  importTemplate,
  sharedMcpScope,
  tabPilotId,
  type GolemTemplate,
} from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { DisplayCase } from '../atelier/display-case.component';
import { ConnectorsCard } from '@/modules/bots/presentation/connectors-card/connectors-card.component';
import { ContextDetail } from '@/modules/bots/presentation/context-detail/context-detail.component';
import { Tour } from '@/modules/bots/presentation/marketplace/tour.component';

@Component({
  selector: 'fauve-marketplace',
  providers: [templateCatalogProviders()],
  imports: [PluginMarket, Vignette, DisplayCase, ConnectorsCard, ContextDetail, Tour],
  templateUrl: './marketplace.component.html',
  styleUrl: './marketplace.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Marketplace {
  protected readonly tr = translate;

  readonly catalog = inject(TemplateCatalogFacade);
  async refresh(code?: string): Promise<void> {
    try {
      await this.catalog.refresh(code);
      if (code) this.message.set(translate('Published to the shared catalog.'));
    } catch {
      this.message.set(
        translate('The shared catalog is unavailable. You can still use a template code.'),
      );
    }
  }
  readonly bots = inject(BotsFacade);
  readonly edits = inject(ContextEditFacade);
  readonly query = signal('');
  readonly category = signal('All');
  readonly editing = signal<GolemTemplate | null>(null);
  readonly managing = signal(false);
  readonly message = signal('');
  readonly busy = signal(false);
  readonly code = signal('');
  readonly servers = mcpPresets;
  readonly installing = signal('');
  readonly templates = computed(() =>
    golemTemplates
      .filter((t) => this.match([t.name, t.description, t.requires, ...t.servers].join(' ')))
      .map((t) => {
        const editing = this.editing();
        return editing?.id === t.id ? editing : t;
      }),
  );
  readonly installed = computed(
    () => new Set(this.bots.bots().map((bot) => (bot.id === tabPilotId ? 'tabs' : bot.templateId))),
  );
  readonly connected = computed(
    () => new Set(this.edits.mcpServers().map((server) => server.name)),
  );
  constructor() {
    void this.refresh();
    this.bots.loadBots();
    this.edits.loadMcpServers(sharedMcpScope);
  }
  show(category: string): boolean {
    return this.category() === 'All' || this.category() === category;
  }
  match(text: string): boolean {
    return text.toLowerCase().includes(this.query().trim().toLowerCase());
  }
  install(t: GolemTemplate, name: string, role: string, routine: boolean): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.bots.createFromTemplate(
      name.trim(),
      role.trim(),
      { appearance: t.appearance },
      (error, created) => {
        this.busy.set(false);
        if (!error || created) this.editing.set(null);
        this.message.set(
          created
            ? name + translate(' installed. Check its settings. ') + error
            : (error ?? name + ' installed. ' + (t.requires ?? translate('Ready to chat.'))),
        );
      },
      { id: t.id, routine },
    );
  }
  add(server: (typeof this.servers)[number]): void {
    if (this.installing() || this.connected().has(server.name)) return;
    this.installing.set(server.name);
    this.edits.saveMcpServer(
      sharedMcpScope,
      { name: server.name, url: server.url, type: 'http', headers: [], askEachTool: true },
      () => this.managing.set(true),
      () => this.installing.set(''),
    );
  }
  share(id: string): void {
    const bot = this.bots.bots().find((b) => b.id === id);
    this.code.set(bot ? exportTemplate(bot) : '');
  }
  receive(value: string): void {
    const entry = importTemplate(value);
    if (!entry) {
      this.message.set(translate('Unknown template code.'));
      return;
    }
    this.category.set('Agents');
    this.query.set(entry.name);
    this.editing.set(entry);
    this.message.set(translate('Review the shared template before installing.'));
    document.querySelector('fauve-marketplace')?.scrollIntoView?.();
  }
}
