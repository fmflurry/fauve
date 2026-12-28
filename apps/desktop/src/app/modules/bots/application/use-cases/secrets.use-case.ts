import { Injectable, inject } from '@angular/core';
import type { SaveSecretRequest, SecretView } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { SecretsPort, type SecretTarget } from '@/modules/bots/core/ports/secrets.port';

@Injectable()
export class SecretsUseCase {
  private readonly port = inject(SecretsPort);

  list(): Observable<SecretView[]> {
    return this.port.list();
  }

  save(name: string, request: SaveSecretRequest): Observable<SecretView> {
    return this.port.save(name, request);
  }

  saveForGolem(
    botId: string,
    name: string,
    value: string,
    target: SecretTarget | null,
  ): Observable<SecretView> {
    return this.port.saveForGolem(botId, name, value, target);
  }

  remove(name: string): Observable<void> {
    return this.port.remove(name);
  }
}
