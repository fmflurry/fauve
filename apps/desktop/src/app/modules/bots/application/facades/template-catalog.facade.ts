import { translate } from '@/core/i18n';
import { Injectable, computed, inject, signal } from '@angular/core';
import { TemplateCatalogPort } from '@/modules/bots/core/ports/template-catalog.port';
@Injectable()
export class TemplateCatalogFacade {
  private readonly port = inject(TemplateCatalogPort);
  private readonly codes = signal<readonly string[] | null>(null);
  readonly available = computed(() => this.codes() !== null);
  readonly published = computed(() => this.codes() ?? []);
  async refresh(code?: string): Promise<void> {
    const list = await this.port.readOrPublish(code);
    this.codes.set(list);
    if (code && !list?.includes(code)) throw new Error(translate('Publication failed'));
  }
}
