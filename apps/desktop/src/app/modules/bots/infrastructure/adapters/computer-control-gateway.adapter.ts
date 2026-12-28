import { Injectable, inject } from '@angular/core';
import { parseComputerControl, type ComputerControl } from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { ComputerControlPort } from '@/modules/bots/core/ports/computer-control.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class ComputerControlGatewayAdapter extends ComputerControlPort {
  private readonly endpoint = inject(GatewayEndpoint);

  read(botId: string): Observable<ComputerControl> {
    return defer(() =>
      from(this.endpoint.get(`/v1/bots/${encodeURIComponent(botId)}/computer-control`)),
    ).pipe(map(controlOf));
  }

  stop(botId: string): Observable<ComputerControl> {
    return defer(() =>
      from(this.endpoint.post(`/v1/bots/${encodeURIComponent(botId)}/computer-control/stop`, {})),
    ).pipe(map(controlOf));
  }
}

function controlOf(payload: unknown): ComputerControl {
  const control =
    typeof payload === 'object' && payload !== null && 'control' in payload
      ? payload.control
      : null;
  const parsed = parseComputerControl(control);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid', 'The machine control answer is invalid');
  }
  return parsed.data;
}
