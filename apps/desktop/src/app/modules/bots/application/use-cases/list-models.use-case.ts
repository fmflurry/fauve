import { translate } from '@/core/i18n';
import { Injectable, inject } from '@angular/core';
import type { ModelList } from '@fauve/shared';
import { timeout, throwError, type Observable } from 'rxjs';
import { GatewayInfoPort } from '@/modules/bots/core/ports/gateway-info.port';

// The gateway may need two 30-second agent handshakes for a model and its efforts.
const modelListTimeout = timeout<ModelList, Observable<never>>({
  first: 65_000,
  with: () => throwError(() => new Error(translate('Loading models timed out. Try again.'))),
});

@Injectable()
export class ListModelsUseCase {
  private readonly port = inject(GatewayInfoPort);

  execute(botId: string): Observable<ModelList> {
    return this.port.models(botId).pipe(modelListTimeout);
  }

  forProvider(
    agent: string,
    model: string | null = null,
    defaults: 'agent' | 'bot' = 'agent',
  ): Observable<ModelList> {
    return this.port.providerModels(agent, model, defaults).pipe(modelListTimeout);
  }
}
