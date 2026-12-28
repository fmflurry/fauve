import type { Observable } from 'rxjs';
import type { SaveSecretRequest, SecretView } from '@fauve/shared';

export type SecretTarget = { readonly hosts: readonly string[] } | { readonly computer: string };

export abstract class SecretsPort {
  abstract list(): Observable<SecretView[]>;
  abstract save(name: string, request: SaveSecretRequest): Observable<SecretView>;
  abstract remove(name: string): Observable<void>;
  abstract saveForGolem(
    botId: string,
    name: string,
    value: string,
    target: SecretTarget | null,
  ): Observable<SecretView>;
}
