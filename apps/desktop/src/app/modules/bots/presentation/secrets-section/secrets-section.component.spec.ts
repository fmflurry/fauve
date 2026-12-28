import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { SaveSecretRequest, SecretView } from '@fauve/shared';
import { of, throwError, type Observable } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SecretsFacade } from '@/modules/bots/application/facades/secrets.facade';
import { ComputersFacade } from '@/modules/bots/application/facades/computers.facade';
import { SecretsUseCase } from '@/modules/bots/application/use-cases/secrets.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { SecretsSection } from '@/modules/bots/presentation/secrets-section/secrets-section.component';

const nimbus = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const ledger = '11111111-2222-4333-8444-555555555555';
const at = '2026-11-23T10:00:00.000Z';

const apiKey: SecretView = { name: 'API_KEY', allGolems: false, botIds: [nimbus], updatedAt: at };

class FakeSecrets {
  secrets: SecretView[] = [apiKey];
  forbidden = false;
  readonly saves: { name: string; request: SaveSecretRequest }[] = [];
  readonly removed: string[] = [];

  list(): Observable<SecretView[]> {
    return this.forbidden
      ? throwError(() => new GatewayRequestError('forbidden', 'Your account cannot do that'))
      : of(this.secrets);
  }
  save(name: string, request: SaveSecretRequest): Observable<SecretView> {
    this.saves.push({ name, request });
    const current = this.secrets.find((secret) => secret.name === name);
    return of({
      name,
      allGolems: request.allGolems ?? current?.allGolems ?? false,
      botIds: request.botIds ?? current?.botIds ?? [],
      updatedAt: at,
      origin:
        request.hosts === undefined ? current?.origin : request.hosts.length > 0 ? 'form' : 'owner',
      hosts: request.hosts ?? current?.hosts,
      ...(request.computers === undefined
        ? current?.computers === undefined
          ? {}
          : { computers: current.computers }
        : request.computers.length > 0
          ? { computers: request.computers }
          : {}),
    });
  }
  remove(name: string): Observable<void> {
    this.removed.push(name);
    return of(undefined);
  }
}

function setup(fake = new FakeSecrets()): {
  fixture: ComponentFixture<SecretsSection>;
  fake: FakeSecrets;
  host: HTMLElement;
} {
  TestBed.configureTestingModule({
    imports: [SecretsSection],
    providers: [
      SecretsFacade,
      { provide: SecretsUseCase, useValue: fake },
      { provide: GatewayConnection, useValue: { activeId: signal('server-1') } },
      {
        provide: BotsFacade,
        useValue: {
          bots: signal([
            { id: nimbus, name: 'Nimbus' },
            { id: ledger, name: 'Ledger' },
          ]),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(SecretsSection);
  fixture.detectChanges();
  return { fixture, fake, host: fixture.nativeElement as HTMLElement };
}

function type(input: HTMLInputElement | null, text: string): void {
  if (input === null) {
    throw new Error('missing input');
  }
  input.value = text;
  input.dispatchEvent(new Event('input'));
}

function expand(fixture: ComponentFixture<SecretsSection>, name: string): void {
  const host = fixture.nativeElement as HTMLElement;
  host.querySelector<HTMLButtonElement>(`[data-secret="${name}"] [data-secret-toggle]`)?.click();
  fixture.detectChanges();
}

describe('SecretsSection', () => {
  it('lists each secret by its reference and grants, with no value field filled', () => {
    const { fixture, host } = setup();
    expand(fixture, 'API_KEY');
    const card = host.querySelector('[data-secret="API_KEY"]');
    expect(card?.textContent).toContain('{{secrets.API_KEY}}');
    const nimbusBox = card?.querySelector<HTMLInputElement>(`[data-golem="${nimbus}"] input`);
    const ledgerBox = card?.querySelector<HTMLInputElement>(`[data-golem="${ledger}"] input`);
    expect(nimbusBox?.checked).toBe(true);
    expect(ledgerBox?.checked).toBe(false);
    const passwords = [...host.querySelectorAll<HTMLInputElement>('input[type="password"]')];
    expect(passwords.every((input) => input.value === '')).toBe(true);
  });

  it('adds a secret with its value, and refuses a name a reference cannot hold', () => {
    const { fixture, fake, host } = setup();
    const form = host.querySelector<HTMLFormElement>('[data-secret-add]');
    type(form?.querySelector('input[type="text"]') ?? null, '1bad');
    type(form?.querySelector('input[type="password"]') ?? null, 'v');
    form?.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(fake.saves).toEqual([]);
    expect(form?.querySelector('input[type="text"]')?.getAttribute('aria-invalid')).toBe('true');

    type(form?.querySelector('input[type="text"]') ?? null, 'API_KEY');
    form?.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(fake.saves).toEqual([]);
    expect(host.querySelector('#secret-name-taken')?.textContent).toContain('API_KEY exists');

    type(form?.querySelector('input[type="text"]') ?? null, 'TOKEN');
    form?.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(fake.saves).toEqual([{ name: 'TOKEN', request: { value: 'v' } }]);
    expect(host.querySelector('[data-secret="TOKEN"]')).not.toBeNull();
    expect(form?.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('');
  });

  it('grants a golem and every golem, and replaces a value', () => {
    const { fixture, fake, host } = setup();
    expand(fixture, 'API_KEY');
    const card = (): Element | null => host.querySelector('[data-secret="API_KEY"]');
    card()?.querySelector<HTMLInputElement>(`[data-golem="${ledger}"] input`)?.click();
    fixture.detectChanges();
    card()?.querySelector<HTMLInputElement>('[data-all-golems] input')?.click();
    fixture.detectChanges();
    const replace = card()?.querySelector<HTMLFormElement>('[data-secret-replace]');
    type(replace?.querySelector('input') ?? null, 'new-value');
    replace?.dispatchEvent(new Event('submit'));
    expect(fake.saves).toEqual([
      { name: 'API_KEY', request: { botIds: [nimbus, ledger] } },
      { name: 'API_KEY', request: { allGolems: true } },
      { name: 'API_KEY', request: { value: 'new-value' } },
    ]);
  });

  it('shows the sites a secret is typed on and keeps them when its value is replaced (ADR 0235)', () => {
    const fake = new FakeSecrets();
    fake.secrets = [
      {
        name: 'TASKBOARD_PASSWORD',
        allGolems: true,
        botIds: [],
        updatedAt: at,
        origin: 'form',
        hosts: ['app.taskboard.example'],
      },
    ];
    const { fixture, host } = setup(fake);
    expand(fixture, 'TASKBOARD_PASSWORD');
    const card = (): Element | null => host.querySelector('[data-secret="TASKBOARD_PASSWORD"]');
    const sites = (): HTMLInputElement | null | undefined =>
      card()?.querySelector<HTMLInputElement>('[data-secret-hosts] input');
    expect(sites()?.value).toBe('app.taskboard.example');
    expect(card()?.querySelector('[data-secret-hosts-note]')?.textContent).toContain(
      'Typed only on app.taskboard.example',
    );
    const replace = card()?.querySelector<HTMLFormElement>('[data-secret-replace]');
    type(replace?.querySelector('input') ?? null, 'new-pass');
    replace?.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(fake.saves).toEqual([{ name: 'TASKBOARD_PASSWORD', request: { value: 'new-pass' } }]);
    expect(sites()?.value).toBe('app.taskboard.example');
  });

  it('saves the sites the owner types, refuses a URL, and clears them', () => {
    const { fixture, fake, host } = setup();
    expand(fixture, 'API_KEY');
    const card = (): Element | null => host.querySelector('[data-secret="API_KEY"]');
    const form = (): HTMLFormElement | null | undefined =>
      card()?.querySelector<HTMLFormElement>('[data-secret-hosts]');
    expect(card()?.querySelector('[data-secret-hosts-note]')?.textContent).toContain(
      'Typed on no site',
    );
    expect(form()?.querySelector('button')?.disabled).toBe(true);

    type(form()?.querySelector('input') ?? null, 'https://app.example.com/login');
    fixture.detectChanges();
    form()?.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(fake.saves).toEqual([]);
    expect(form()?.querySelector('input')?.getAttribute('aria-invalid')).toBe('true');

    type(form()?.querySelector('input') ?? null, 'App.Example.com, www.example.com');
    form()?.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(card()?.querySelector<HTMLInputElement>('[data-secret-hosts] input')?.value).toBe(
      'app.example.com, www.example.com',
    );

    type(form()?.querySelector('input') ?? null, '');
    form()?.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(fake.saves).toEqual([
      { name: 'API_KEY', request: { hosts: ['app.example.com', 'www.example.com'] } },
      { name: 'API_KEY', request: { hosts: [] } },
    ]);
    expect(card()?.querySelector('[data-secret-hosts-note]')?.textContent).toContain(
      'Typed on no site',
    );
  });

  it('names the computer a secret is bound to, and unbinds it (ADR 0243)', () => {
    const mini = '11111111-1111-4111-8111-111111111111';
    const fake = new FakeSecrets();
    fake.secrets = [
      { ...apiKey, name: 'MAC_PASSWORD', origin: 'form', hosts: [], computers: [mini] },
      apiKey,
    ];
    TestBed.overrideProvider(ComputersFacade, {
      useValue: {
        computers: signal([{ id: mini, name: 'Mac mini' }]),
        load: () => undefined,
      },
    });
    const { fixture, host } = setup(fake);
    expect(
      host.querySelector('[data-secret="MAC_PASSWORD"] [data-secret-summary]')?.textContent,
    ).toBe('Nimbus · 1 computer');
    expand(fixture, 'MAC_PASSWORD');
    const line = host.querySelector('[data-secret="MAC_PASSWORD"] [data-secret-computers]');
    expect(line?.textContent).toContain('For Mac mini');
    expect(
      host.querySelector('[data-secret="MAC_PASSWORD"] [data-secret-hosts-note]')?.textContent,
    ).toContain('Typed on no site: it is bound to a computer.');
    expect(host.querySelector('[data-secret="API_KEY"] [data-secret-computers]')).toBeNull();
    line?.querySelector<HTMLButtonElement>('button')?.click();
    fixture.detectChanges();
    expect(fake.saves).toEqual([{ name: 'MAC_PASSWORD', request: { computers: [] } }]);
    expect(host.querySelector('[data-secret="MAC_PASSWORD"] [data-secret-computers]')).toBeNull();
  });

  it('deletes a secret only after the owner confirms', () => {
    const { fixture, fake, host } = setup();
    expand(fixture, 'API_KEY');
    const buttons = (): HTMLButtonElement[] => [
      ...host.querySelectorAll<HTMLButtonElement>('[data-secret="API_KEY"] button'),
    ];
    buttons()
      .find((button) => button.textContent?.trim() === 'Delete secret')
      ?.click();
    fixture.detectChanges();
    expect(fake.removed).toEqual([]);
    buttons()
      .find((button) => button.textContent?.trim() === 'Delete')
      ?.click();
    fixture.detectChanges();
    expect(fake.removed).toEqual(['API_KEY']);
    expect(host.querySelector('[data-secret="API_KEY"]')).toBeNull();
  });

  it("tells a member's device the vault is the owner's", () => {
    const fake = new FakeSecrets();
    fake.forbidden = true;
    const { host } = setup(fake);
    expect(host.querySelector('[data-secrets-forbidden]')).not.toBeNull();
    expect(host.querySelector('[data-secret-add]')).toBeNull();
  });

  it("shows a webhook's secret as its golem's, with nothing to replace, regrant, or delete", () => {
    const fake = new FakeSecrets();
    const name = 'WEBHOOK_SECRET_44444444222243338444555555555555';
    fake.secrets = [
      apiKey,
      {
        name,
        allGolems: false,
        botIds: [ledger],
        updatedAt: at,
        routineId: '44444444-2222-4333-8444-555555555555',
      },
    ];
    const { fixture, host } = setup(fake);
    const card = host.querySelector(`[data-secret="${name}"]`);
    expect(card?.querySelector('[data-secret-summary]')?.textContent).toBe('Webhook · Ledger');
    expand(fixture, name);
    const detail = card?.querySelector('[data-secret-detail]');
    expect(detail?.querySelector('[data-hook-secret-note]')?.textContent).toContain('Ledger alone');
    expect(detail?.querySelector('input')).toBeNull();
    expect(detail?.querySelector('button')).toBeNull();
    expand(fixture, 'API_KEY');
    expect(host.querySelector('[data-secret="API_KEY"] [data-secret-replace]')).not.toBeNull();
  });

  it('shows one compact row per secret, with its name, a short summary, and its date', () => {
    const fake = new FakeSecrets();
    fake.secrets = [
      apiKey,
      { name: 'OPENAI_KEY', allGolems: true, botIds: [], updatedAt: at },
      { name: 'NONE_YET', allGolems: false, botIds: [], updatedAt: at },
      { name: 'TWO', allGolems: false, botIds: [nimbus, ledger], updatedAt: at, hosts: ['a.io'] },
      {
        name: 'MANY_SITES',
        allGolems: true,
        botIds: [],
        updatedAt: at,
        hosts: ['a.io', 'b.io'],
      },
    ];
    const { host } = setup(fake);
    const summary = (name: string): string | undefined =>
      host.querySelector(`[data-secret="${name}"] [data-secret-summary]`)?.textContent?.trim();
    expect(summary('API_KEY')).toBe('Nimbus');
    expect(summary('OPENAI_KEY')).toBe('All agents');
    expect(summary('NONE_YET')).toBe('No agent');
    expect(summary('TWO')).toBe('2 agents · a.io');
    expect(summary('MANY_SITES')).toBe('All agents · 2 sites');
    const row = host.querySelector('[data-secret="API_KEY"] [data-secret-toggle]');
    expect(row?.textContent).toContain('API_KEY');
    expect(row?.textContent).toContain('2026-11-23');
    expect(row?.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[data-secret-detail]')).toBeNull();
    expect(host.querySelector('[data-secrets-list] input')).toBeNull();
  });

  it('opens one secret at a time, and closes it on a second click or on Escape', () => {
    const fake = new FakeSecrets();
    fake.secrets = [apiKey, { name: 'TOKEN', allGolems: true, botIds: [], updatedAt: at }];
    const { fixture, host } = setup(fake);
    const row = (name: string): HTMLButtonElement | null =>
      host.querySelector<HTMLButtonElement>(`[data-secret="${name}"] [data-secret-toggle]`);
    const detail = (name: string): Element | null =>
      host.querySelector(`[data-secret="${name}"] [data-secret-detail]`);

    expand(fixture, 'API_KEY');
    expect(row('API_KEY')?.getAttribute('aria-expanded')).toBe('true');
    expect(row('API_KEY')?.getAttribute('aria-controls')).toBe(detail('API_KEY')?.id);
    expect(detail('API_KEY')).not.toBeNull();

    expand(fixture, 'TOKEN');
    expect(detail('API_KEY')).toBeNull();
    expect(row('API_KEY')?.getAttribute('aria-expanded')).toBe('false');
    expect(detail('TOKEN')).not.toBeNull();

    expand(fixture, 'TOKEN');
    expect(detail('TOKEN')).toBeNull();

    expand(fixture, 'API_KEY');
    const field = detail('API_KEY')?.querySelector<HTMLInputElement>('[data-secret-replace] input');
    field?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(detail('API_KEY')).toBeNull();
    expect(row('API_KEY')?.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(row('API_KEY'));
  });

  it('drops a pending delete when the secret is closed', () => {
    const { fixture, fake, host } = setup();
    expand(fixture, 'API_KEY');
    host
      .querySelector<HTMLButtonElement>('[data-secret="API_KEY"] [data-secret-delete] button')
      ?.click();
    fixture.detectChanges();
    expect(host.querySelector('[data-secret-delete]')?.textContent).toContain('Delete API_KEY?');
    expand(fixture, 'API_KEY');
    expand(fixture, 'API_KEY');
    expect(host.querySelector('[data-secret-delete]')?.textContent).not.toContain(
      'Delete API_KEY?',
    );
    expect(fake.removed).toEqual([]);
  });
});
