import { TestBed } from '@angular/core/testing';
import type { SaveSecretRequest, SecretView } from '@fauve/shared';
import { Observable, Subject, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { SecretsFacade } from '@/modules/bots/application/facades/secrets.facade';
import { SecretsUseCase } from '@/modules/bots/application/use-cases/secrets.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';

const at = '2026-11-30T10:00:00.000Z';

const secret = (name: string): SecretView => ({ name, allGolems: true, botIds: [], updatedAt: at });

class FakeSecrets {
  listed: SecretView[] = [secret('GITHUB_TOKEN')];
  reply: Observable<SecretView[]> | null = null;
  refuse: Error | null = null;
  reads = 0;
  list(): Observable<SecretView[]> {
    this.reads += 1;
    if (this.refuse !== null) {
      const refused = this.refuse;
      return throwError(() => refused);
    }
    return this.reply ?? of(this.listed);
  }
  save(name: string, request: SaveSecretRequest): Observable<SecretView> {
    return of({ ...secret(name), allGolems: request.allGolems ?? true });
  }
  remove(): Observable<void> {
    return of(undefined);
  }
}

function setup(): { facade: SecretsFacade; secrets: FakeSecrets } {
  const secrets = new FakeSecrets();
  TestBed.configureTestingModule({
    providers: [SecretsFacade, { provide: SecretsUseCase, useValue: secrets }],
  });
  return { facade: TestBed.inject(SecretsFacade), secrets };
}

describe('SecretsFacade', () => {
  it('reads the vault into its store', () => {
    const { facade } = setup();

    facade.reload();

    expect(facade.secrets().map((entry) => entry.name)).toEqual(['GITHUB_TOKEN']);
    expect(facade.store.get('SECRETS')().status).toBe('Success');
  });

  it('puts a saved secret in order and takes a deleted one out, with no read', () => {
    const { facade, secrets } = setup();
    facade.reload();

    expect(facade.add('API_KEY', 'value')).toBe('added');
    expect(facade.add('API_KEY', 'value')).toBe('exists');
    expect(facade.secrets().map((entry) => entry.name)).toEqual(['API_KEY', 'GITHUB_TOKEN']);

    facade.remove(secret('GITHUB_TOKEN'));
    expect(facade.secrets().map((entry) => entry.name)).toEqual(['API_KEY']);
    expect(secrets.reads).toBe(1);
  });

  it('sets the sites as host names, none clears them, and refuses a URL or too many', () => {
    const { facade, secrets } = setup();
    const saves: SaveSecretRequest[] = [];
    const save = secrets.save.bind(secrets);
    secrets.save = (name, request) => {
      saves.push(request);
      return save(name, request);
    };
    facade.reload();

    expect(facade.setHosts(secret('GITHUB_TOKEN'), ' App.Example.com,www.example.com ')).toBe(
      'saved',
    );
    expect(facade.setHosts(secret('GITHUB_TOKEN'), '  ')).toBe('saved');
    expect(facade.setHosts(secret('GITHUB_TOKEN'), 'https://example.com')).toBe('invalid');
    expect(facade.setHosts(secret('GITHUB_TOKEN'), 'a.fr b.fr c.fr d.fr e.fr')).toBe('invalid');
    expect(saves).toEqual([{ hosts: ['app.example.com', 'www.example.com'] }, { hosts: [] }]);
  });

  it("says a member's device may not read the vault", () => {
    const { facade, secrets } = setup();
    secrets.refuse = new GatewayRequestError('forbidden', 'Only the owner');

    facade.reload();

    expect(facade.forbidden()).toBe(true);
    expect(facade.error()).toBeNull();
    expect(facade.secrets()).toEqual([]);
  });

  it('empties the vault for another server and drops the old reply', () => {
    const { facade, secrets } = setup();
    const late = new Subject<SecretView[]>();
    secrets.reply = late;
    facade.reload();

    secrets.reply = of([]);
    facade.reload();
    late.next([secret('OLD')]);

    expect(facade.secrets()).toEqual([]);
  });
});
