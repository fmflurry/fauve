import { inject, Injectable } from '@angular/core';
import { parseShoppingList, type ShoppingChange } from '@fauve/shared';
import { defer, map } from 'rxjs';
import { ShoppingPort } from '@/modules/bots/core/ports/shopping.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';

const path = '/v1/plugins/shopping';
function read(payload: unknown) {
  const result = parseShoppingList(payload);
  if (!result.success) throw new GatewayRequestError('invalid', 'Liste de courses invalide.');
  return result.data;
}

@Injectable()
export class ShoppingGatewayAdapter implements ShoppingPort {
  private readonly endpoint = inject(GatewayEndpoint);
  list() {
    return defer(() => this.endpoint.get(path)).pipe(map(read));
  }
  change(change: ShoppingChange) {
    return defer(() => this.endpoint.post(path, change)).pipe(map(read));
  }
}
