import { Injectable, inject } from '@angular/core';
import type { ProviderUsage } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { ProviderUsagePort } from '@/modules/bots/core/ports/provider-usage.port';

@Injectable()
export class LoadProviderUsageUseCase {
  private readonly port = inject(ProviderUsagePort);

  execute(fresh = false): Observable<ProviderUsage[]> {
    return this.port.usage(fresh);
  }
}
