import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import type { HostMcpHttpServer, HostMcpStatus } from '@fauve/shared';
import { HostMcpFacade } from '@/modules/bots/application/facades/host-mcp.facade';
import { inputValue } from '@/modules/bots/presentation/input-value';

type Draft = {
  readonly name: string;
  readonly url: string;
  readonly tokenEnv: string;
};

const refreshMs = 15_000;

@Component({
  selector: 'fauve-host-mcp-editor',
  templateUrl: './host-mcp-editor.component.html',
  styleUrl: './host-mcp-editor.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HostMcpEditor {
  protected readonly tr = translate;

  readonly facade = inject(HostMcpFacade);
  readonly draft = signal<Draft[]>([]);
  readonly problem = signal<string | null>(null);
  readonly envServers = computed(() =>
    this.facade.servers().filter((server) => server.source === 'env'),
  );
  private readonly dirty = signal(false);

  constructor() {
    effect(() => {
      if (!this.facade.loaded() || this.dirty()) {
        return;
      }
      this.draft.set(savedRows(this.facade.servers()));
    });
    this.facade.load();
    const timer = setInterval(() => this.facade.load(), refreshMs);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  add(): void {
    if (!this.facade.loaded()) {
      return;
    }
    this.dirty.set(true);
    this.problem.set(null);
    this.draft.update((rows) => [...rows, { name: '', url: '', tokenEnv: '' }]);
  }

  edit(index: number, field: keyof Draft, event: Event): void {
    const value = inputValue(event);
    this.dirty.set(true);
    this.problem.set(null);
    this.draft.update((rows) =>
      rows.map((row, rowIndex) => (rowIndex === index ? { ...row, [field]: value } : row)),
    );
  }

  remove(index: number): void {
    this.dirty.set(true);
    this.problem.set(null);
    this.draft.update((rows) => rows.filter((_, rowIndex) => rowIndex !== index));
  }

  save(): void {
    if (!this.facade.loaded() || this.facade.saving()) {
      return;
    }
    const servers: HostMcpHttpServer[] = this.draft().map((row) => ({
      name: row.name.trim(),
      transport: 'http',
      url: row.url.trim(),
      tokenEnv: row.tokenEnv.trim() === '' ? null : row.tokenEnv.trim(),
    }));
    this.facade.save(servers, (message) => {
      this.problem.set(message);
      if (message === null) {
        this.dirty.set(false);
      }
    });
  }
}

function savedRows(servers: readonly HostMcpStatus[]): Draft[] {
  return servers
    .filter((server) => server.source === 'settings' && server.transport === 'http')
    .map((server) => ({
      name: server.name,
      url: server.target,
      tokenEnv: server.tokenEnv ?? '',
    }));
}
