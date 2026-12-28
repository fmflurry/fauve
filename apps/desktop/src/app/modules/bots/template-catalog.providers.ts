import type { Provider } from '@angular/core';
import { TemplateCatalogPort } from '@/modules/bots/core/ports/template-catalog.port';
import { TemplateCatalogAdapter } from '@/modules/bots/infrastructure/adapters/template-catalog.adapter';
import { TemplateCatalogFacade } from '@/modules/bots/application/facades/template-catalog.facade';
export function templateCatalogProviders(): Provider[] {
  return [
    TemplateCatalogFacade,
    { provide: TemplateCatalogPort, useClass: TemplateCatalogAdapter },
  ];
}
