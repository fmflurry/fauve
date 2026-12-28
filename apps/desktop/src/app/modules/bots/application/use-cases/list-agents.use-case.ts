import { Injectable, inject } from '@angular/core';
import type { AgentSummary } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { GatewayInfoPort } from '@/modules/bots/core/ports/gateway-info.port';

@Injectable()
export class ListAgentsUseCase {
  private readonly port = inject(GatewayInfoPort);

  execute(): Observable<AgentSummary[]> {
    return this.port.agents();
  }
}
