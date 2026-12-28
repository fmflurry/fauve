import { Injectable, inject } from '@angular/core';
import { parseBackupState, type BackupState } from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { BackupsPort } from '@/modules/bots/core/ports/backups.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

const base = '/v1/backups';

@Injectable()
export class BackupsGatewayAdapter extends BackupsPort {
  private readonly endpoint = inject(GatewayEndpoint);

  read(): Observable<BackupState> {
    return state(() => this.endpoint.get(base));
  }

  create(): Observable<BackupState> {
    return state(() => this.endpoint.post(base, {}));
  }

  remove(id: string): Observable<BackupState> {
    return state(() => this.endpoint.delete(`${base}/${encodeURIComponent(id)}`));
  }

  restore(id: string): Observable<BackupState> {
    return state(() => this.endpoint.put(`${base}/restore`, { id }));
  }

  cancelRestore(): Observable<BackupState> {
    return state(() => this.endpoint.delete(`${base}/restore`));
  }
}

function state(request: () => Promise<unknown>): Observable<BackupState> {
  return defer(() => from(request())).pipe(
    map((payload) => {
      const parsed = parseBackupState(payload);
      if (!parsed.success) {
        throw new GatewayRequestError('invalid', 'The backup list is invalid');
      }
      return parsed.data;
    }),
  );
}
