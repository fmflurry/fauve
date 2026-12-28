import { translate } from '@/core/i18n';
import { PatchSocket, type SocketState } from './patch-socket.component';
import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  OnDestroy,
} from '@angular/core';
import type { ConnectorId, ConnectorView, Office365SignIn } from '@fauve/shared';
import { openExternal } from '@/context-menu/clipboard';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { matchesName } from '@/modules/bots/core/rules/name-search';
import { AppleAppsCard } from '@/modules/bots/presentation/apple-apps-card/apple-apps-card.component';

@Component({
  selector: 'fauve-connectors-card',
  imports: [PatchSocket, AppleAppsCard, DatePipe],
  templateUrl: './connectors-card.component.html',
  styleUrls: ['./connector-controls.css', './connectors-card.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConnectorsCard implements OnDestroy {
  protected readonly tr = translate;

  private readonly edits = inject(ContextEditFacade);
  private poll: ReturnType<typeof setInterval> | null = null;

  readonly workshop = input(false);
  socket(connector: ConnectorView): SocketState {
    if (this.saving(connector.id)) return 'working';
    if (!connector.enabled) return 'off';
    if (!connector.available || connector.signIn?.state === 'failed') return 'error';
    if (connector.signIn && connector.signIn.state !== 'signed-in') return 'waiting';
    return 'on';
  }

  readonly query = input('');
  readonly descriptions: Record<ConnectorId, string> = {
    get 'apple-apps'() {
      return translate(
        'Mail, Calendar, Contacts, Reminders, Notes, Messages and Safari on the host Mac.',
      );
    },
    get office365() {
      return translate('Outlook mail, calendar, contacts and OneDrive.');
    },
  };
  readonly connectors = computed(() =>
    this.edits
      .connectors()
      .filter((c) =>
        matchesName([c.name, c.serverName, this.descriptions[c.id]].join(' '), this.query()),
      ),
  );
  readonly hostDevice = this.edits.connectorsHostDevice;
  readonly asking = this.edits.connectorsAsking;
  readonly error = this.edits.connectorsError;
  private readonly savingIds = computed(() => new Set(this.edits.connectorsSaving()));
  private readonly pending = computed(
    () => this.connectors().find((entry) => entry.signIn?.state === 'pending') !== undefined,
  );

  constructor() {
    this.edits.loadConnectors();
    effect(() => {
      const waiting = this.pending();
      if (waiting && this.poll === null) {
        this.poll = setInterval(() => this.edits.loadConnectors(), 3_000);
      } else if (!waiting && this.poll !== null) {
        clearInterval(this.poll);
        this.poll = null;
      }
    });
  }

  ngOnDestroy(): void {
    if (this.poll !== null) {
      clearInterval(this.poll);
      this.poll = null;
    }
  }

  saving(id: ConnectorId): boolean {
    return this.savingIds().has(id);
  }

  canSwitch(connector: ConnectorView): boolean {
    return (
      connector.available &&
      (!connector.hostOnly || this.hostDevice()) &&
      !this.saving(connector.id)
    );
  }

  toggle(connector: ConnectorView, event: Event): void {
    const input = event.target as HTMLInputElement;
    this.edits.toggleConnector(connector.id, input.checked, () => {
      input.checked = connector.enabled;
    });
  }

  startSignIn(): void {
    this.edits.startOffice365SignIn();
  }

  checkSignIn(): void {
    this.edits.checkOffice365SignIn();
  }

  signOut(): void {
    this.edits.signOutOffice365();
  }

  signInLabel(signIn: Office365SignIn): string {
    switch (signIn.state) {
      case 'signed-in':
        return signIn.account === null
          ? translate('Signed in.')
          : translate('Signed in as {0}.', signIn.account);
      case 'pending':
        return translate('Waiting for the Microsoft sign-in…');
      case 'failed':
        return signIn.message ?? translate('Microsoft sign-in failed. Try again.');
      case 'signed-out':
        return signIn.message ?? translate('Not signed in.');
      case 'unknown':
        return translate('Sign-in not checked yet.');
    }
  }

  open(url: string): void {
    void openExternal(url);
  }
}
