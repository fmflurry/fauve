import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { secretHostsMax, secretValueMaxLength, type SecretView } from '@fauve/shared';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SecretsFacade } from '@/modules/bots/application/facades/secrets.facade';
import { ComputersFacade } from '@/modules/bots/application/facades/computers.facade';

@Component({
  selector: 'fauve-secrets-section',
  templateUrl: './secrets-section.component.html',
  styleUrl: './secrets-section.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SecretsSection {
  protected readonly tr = translate;

  private readonly facade = inject(SecretsFacade);
  private readonly bots = inject(BotsFacade);
  private readonly computers = inject(ComputersFacade, { optional: true });

  readonly valueMax = secretValueMaxLength;
  readonly hostsMax = secretHostsMax;
  readonly example = '{{secrets.NAME}}';
  readonly secrets = this.facade.secrets;
  readonly error = this.facade.error;
  readonly busy = this.facade.busy;
  readonly forbidden = this.facade.forbidden;
  readonly golems = this.bots.bots;
  readonly newName = signal('');
  readonly newValue = signal('');
  readonly nameInvalid = signal(false);
  readonly nameTaken = signal(false);
  readonly replacing = signal<Readonly<Record<string, string>>>({});
  readonly removing = signal<string | null>(null);
  readonly hostDrafts = signal<Readonly<Record<string, string>>>({});
  readonly hostsInvalid = signal<string | null>(null);
  readonly expanded = signal<string | null>(null);

  constructor() {
    const connection = inject(GatewayConnection);
    effect(() => {
      connection.activeId();
      untracked(() => {
        this.facade.reload();
        this.computers?.load();
      });
    });
  }

  boundComputers(secret: SecretView): string {
    const known = this.computers?.computers() ?? [];
    return (secret.computers ?? [])
      .map((id) => known.find((computer) => computer.id === id)?.name ?? `computer ${id}`)
      .join(', ');
  }

  unbindComputers(secret: SecretView): void {
    this.facade.setComputers(secret, []);
  }

  toggle(secret: SecretView): void {
    this.removing.set(null);
    this.expanded.update((open) => (open === secret.name ? null : secret.name));
  }

  collapse(event: Event): void {
    if (this.expanded() === null) {
      return;
    }
    event.stopPropagation();
    this.removing.set(null);
    this.expanded.set(null);
    const entry = event.currentTarget;
    if (entry instanceof HTMLElement) {
      entry.querySelector<HTMLButtonElement>('[data-secret-toggle]')?.focus();
    }
  }

  summary(secret: SecretView): string {
    if (secret.routineId !== undefined) {
      return translate('Webhook · {0}', this.golemName(secret.botIds[0]));
    }
    const parts = [this.grantSummary(secret)];
    const hosts = secret.hosts ?? [];
    if (hosts.length === 1) {
      parts.push(hosts[0] ?? '');
    } else if (hosts.length > 1) {
      parts.push(`${hosts.length} sites`);
    }
    const computers = (secret.computers ?? []).length;
    if (computers > 0) {
      parts.push(computers === 1 ? '1 computer' : `${computers} computers`);
    }
    return parts.join(' · ');
  }

  private grantSummary(secret: SecretView): string {
    if (secret.allGolems) {
      return translate('All agents');
    }
    const count = secret.botIds.length;
    if (count === 0) {
      return translate('No agent');
    }
    return count === 1 ? this.golemName(secret.botIds[0]) : `${count} ${translate('agents')}`;
  }

  golemName(botId: string | undefined): string {
    return this.golems().find((golem) => golem.id === botId)?.name ?? translate('its agent');
  }

  reference(secret: SecretView): string {
    return `{{secrets.${secret.name}}}`;
  }

  granted(secret: SecretView, golemId: string): boolean {
    return secret.botIds.includes(golemId);
  }

  onNewName(event: Event): void {
    this.newName.set(value(event));
    this.nameInvalid.set(false);
    this.nameTaken.set(false);
  }

  onNewValue(event: Event): void {
    this.newValue.set(value(event));
  }

  add(event: Event): void {
    event.preventDefault();
    const outcome = this.facade.add(this.newName(), this.newValue());
    this.nameTaken.set(outcome === 'exists');
    if (outcome !== 'added') {
      this.nameInvalid.set(outcome === 'invalid');
      return;
    }
    this.newName.set('');
    this.newValue.set('');
  }

  onReplacement(secret: SecretView, event: Event): void {
    this.replacing.update((all) => ({ ...all, [secret.name]: value(event) }));
  }

  replace(secret: SecretView, event: Event): void {
    event.preventDefault();
    if (this.facade.replaceValue(secret, this.replacing()[secret.name] ?? '')) {
      this.replacing.update((all) => ({ ...all, [secret.name]: '' }));
    }
  }

  savedHosts(secret: SecretView): string {
    return (secret.hosts ?? []).join(', ');
  }

  hostDraft(secret: SecretView): string {
    return this.hostDrafts()[secret.name] ?? this.savedHosts(secret);
  }

  hostsChanged(secret: SecretView): boolean {
    return this.hostDraft(secret).trim() !== this.savedHosts(secret);
  }

  onHosts(secret: SecretView, event: Event): void {
    this.hostDrafts.update((all) => ({ ...all, [secret.name]: value(event) }));
    this.hostsInvalid.set(null);
  }

  saveHosts(secret: SecretView, event: Event): void {
    event.preventDefault();
    if (this.facade.setHosts(secret, this.hostDraft(secret)) === 'invalid') {
      this.hostsInvalid.set(secret.name);
      return;
    }
    this.hostDrafts.update((all) => {
      const rest = { ...all };
      delete rest[secret.name];
      return rest;
    });
  }

  onAllGolems(secret: SecretView, event: Event): void {
    const on = checked(event);
    reset(event, secret.allGolems);
    this.facade.setAllGolems(secret, on);
  }

  onGolem(secret: SecretView, golemId: string, event: Event): void {
    const on = checked(event);
    reset(event, this.granted(secret, golemId));
    this.facade.setGolem(secret, golemId, on);
  }

  askRemove(secret: SecretView): void {
    this.removing.set(secret.name);
  }

  cancelRemove(): void {
    this.removing.set(null);
  }

  remove(secret: SecretView): void {
    this.removing.set(null);
    this.expanded.set(null);
    this.facade.remove(secret);
  }
}

function value(event: Event): string {
  return event.target instanceof HTMLInputElement ? event.target.value : '';
}

function reset(event: Event, held: boolean): void {
  if (event.target instanceof HTMLInputElement) {
    event.target.checked = held;
  }
}

function checked(event: Event): boolean {
  return event.target instanceof HTMLInputElement && event.target.checked;
}
