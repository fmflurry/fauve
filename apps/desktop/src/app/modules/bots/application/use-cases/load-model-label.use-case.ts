import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { GatewayInfoPort } from '@/modules/bots/core/ports/gateway-info.port';

@Injectable()
export class LoadModelLabelUseCase {
  private readonly port = inject(GatewayInfoPort);

  execute(): Observable<string> {
    return this.port.modelLabel();
  }
}
