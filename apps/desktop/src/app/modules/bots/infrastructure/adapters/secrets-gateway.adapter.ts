import { Injectable, inject } from '@angular/core';
import {
  parseSecretList,
  parseSecretView,
  type SaveSecretRequest,
  type SecretView,
} from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { SecretsPort, type SecretTarget } from '@/modules/bots/core/ports/secrets.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class SecretsGatewayAdapter extends SecretsPort {
  private readonly endpoint = inject(GatewayEndpoint);

  list(): Observable<SecretView[]> {
    return defer(() => from(this.endpoint.get('/v1/secrets'))).pipe(
      map((payload) => {
        const parsed = parseSecretList(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The secret list is invalid');
        }
        return parsed.data.secrets;
      }),
    );
  }

  save(name: string, request: SaveSecretRequest): Observable<SecretView> {
    return defer(() =>
      from(this.endpoint.put(`/v1/secrets/${encodeURIComponent(name)}`, request)),
    ).pipe(
      map((payload) => {
        const parsed = parseSecretView(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The secret is invalid');
        }
        return parsed.data;
      }),
    );
  }

  saveForGolem(
    botId: string,
    name: string,
    value: string,
    target: SecretTarget | null,
  ): Observable<SecretView> {
    return defer(() =>
      from(
        this.endpoint.put(
          `/v1/bots/${encodeURIComponent(botId)}/secrets/${encodeURIComponent(name)}`,
          target === null
            ? { value }
            : 'computer' in target
              ? { value, computer: target.computer }
              : { value, hosts: target.hosts },
        ),
      ),
    ).pipe(
      map((payload) => {
        const parsed = parseSecretView(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The secret is invalid');
        }
        return parsed.data;
      }),
    );
  }

  remove(name: string): Observable<void> {
    return defer(() => from(this.endpoint.delete(`/v1/secrets/${encodeURIComponent(name)}`))).pipe(
      map(() => undefined),
    );
  }
}
