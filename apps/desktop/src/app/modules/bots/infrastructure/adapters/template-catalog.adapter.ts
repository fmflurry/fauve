import { Injectable, inject } from '@angular/core';
import { importTemplate } from '@fauve/shared';
import { TemplateCatalogPort } from '@/modules/bots/core/ports/template-catalog.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
@Injectable()
export class TemplateCatalogAdapter extends TemplateCatalogPort {
  private readonly endpoint = inject(GatewayEndpoint);
  async readOrPublish(code?: string): Promise<readonly string[] | null> {
    const path = '/v1/templates';
    const result = await (code ? this.endpoint.post(path, code) : this.endpoint.get(path));
    if (
      !result ||
      typeof result !== 'object' ||
      !('enabled' in result) ||
      result.enabled !== true ||
      !('codes' in result) ||
      !Array.isArray(result.codes)
    )
      return null;
    return result.codes.filter(
      (item): item is string => typeof item === 'string' && importTemplate(item) !== null,
    );
  }
}
