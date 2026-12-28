import { translate } from '@/core/i18n';
import { Injectable, computed, inject, signal } from '@angular/core';
import {
  secretHosts,
  secretNamePattern,
  type SaveSecretRequest,
  type SecretView,
} from '@fauve/shared';
import { syncToStore } from 'flurryx';
import { EMPTY, catchError, filter, type Observable } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { SecretsStore } from '@/modules/bots/application/store/secrets.store';
import { SecretsUseCase } from '@/modules/bots/application/use-cases/secrets.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

const noSecrets: SecretView[] = [];

@Injectable()
export class SecretsFacade {
  readonly store = inject(SecretsStore);
  private readonly useCase = inject(SecretsUseCase);
  private readonly errorState = signal<string | null>(null);
  private readonly busyState = signal(false);
  private readonly forbiddenState = signal(false);
  private ticket = 0;

  readonly secrets = computed<SecretView[]>(() => this.store.get('SECRETS')().data ?? noSecrets);
  readonly error = this.errorState.asReadonly();
  readonly busy = this.busyState.asReadonly();
  readonly forbidden = this.forbiddenState.asReadonly();

  @Untracked()
  reload(): void {
    this.ticket += 1;
    this.store.clear('SECRETS');
    this.forbiddenState.set(false);
    this.errorState.set(null);
    const ticket = this.ticket;
    this.useCase
      .list()
      .pipe(
        catchError((error: unknown) => {
          if (ticket !== this.ticket) {
            return EMPTY;
          }
          if (error instanceof GatewayRequestError && error.code === 'forbidden') {
            this.forbiddenState.set(true);
          } else {
            this.fail(error, translate('Could not read the secrets'));
          }
          return EMPTY;
        }),
        filter(() => ticket === this.ticket),
        syncToStore(this.store, 'SECRETS'),
      )
      .subscribe();
  }

  @Untracked()
  add(name: string, value: string): 'added' | 'invalid' | 'exists' {
    const trimmed = name.trim();
    if (!secretNamePattern.test(trimmed) || value.length === 0) {
      return 'invalid';
    }
    if (this.secrets().some((secret) => secret.name === trimmed)) {
      return 'exists';
    }
    this.save(trimmed, { value });
    return 'added';
  }

  @Untracked()
  replaceValue(secret: SecretView, value: string): boolean {
    if (value.length === 0) {
      return false;
    }
    this.save(secret.name, { value });
    return true;
  }

  @Untracked()
  setHosts(secret: SecretView, typed: string): 'saved' | 'invalid' {
    const words = typed.split(/[\s,]+/).filter((word) => word.length > 0);
    const hosts = words.length === 0 ? [] : secretHosts(words);
    if (hosts === null) {
      return 'invalid';
    }
    this.save(secret.name, { hosts });
    return 'saved';
  }

  @Untracked()
  setComputers(secret: SecretView, computers: readonly string[]): void {
    this.save(secret.name, { computers: [...computers] });
  }

  @Untracked()
  setAllGolems(secret: SecretView, on: boolean): void {
    this.save(secret.name, { allGolems: on });
  }

  @Untracked()
  setGolem(secret: SecretView, golemId: string, on: boolean): void {
    const botIds = on
      ? [...secret.botIds.filter((id) => id !== golemId), golemId]
      : secret.botIds.filter((id) => id !== golemId);
    this.save(secret.name, { botIds });
  }

  @Untracked()
  remove(secret: SecretView): void {
    this.run(this.useCase.remove(secret.name), () =>
      this.setSecrets(this.secrets().filter((entry) => entry.name !== secret.name)),
    );
  }

  private save(name: string, request: SaveSecretRequest): void {
    this.run(this.useCase.save(name, request), (saved) =>
      this.setSecrets(
        [...this.secrets().filter((entry) => entry.name !== saved.name), saved].sort((a, b) =>
          a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
        ),
      ),
    );
  }

  private setSecrets(secrets: SecretView[]): void {
    this.store.update('SECRETS', { data: secrets });
  }

  private run<T>(task: Observable<T>, done: (value: T) => void): void {
    const ticket = this.ticket;
    this.busyState.set(true);
    this.errorState.set(null);
    task.subscribe({
      next: (value) => {
        this.busyState.set(false);
        if (ticket === this.ticket) {
          done(value);
        }
      },
      error: (error: unknown) => {
        this.busyState.set(false);
        if (ticket === this.ticket) {
          this.fail(error, translate('The change did not save'));
        }
      },
    });
  }

  private fail(error: unknown, fallback: string): void {
    this.errorState.set(
      error instanceof Error && error.message.length > 0 ? error.message : fallback,
    );
  }
}
