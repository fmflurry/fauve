import { translate } from '@/core/i18n';
import { Vignette } from '../atelier/vignette.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { GatewayConnection } from '@/connection/gateway-connection';
import {
  doctorGolemId,
  hostEquivalentPermissions,
  type Member,
  type MemberPermission,
} from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { MembersFacade } from '@/modules/bots/application/facades/members.facade';

type Platform = 'darwin' | 'linux' | 'ios';

const permissionRows: readonly {
  readonly id: MemberPermission;
  readonly label: string;
  readonly detail: string;
}[] = [
  {
    id: 'golems.chat',
    get label() {
      return translate('Use the shared golems');
    },
    get detail() {
      return translate('Read and send messages, answer their cards, and dictate.');
    },
  },
  {
    id: 'golems.configure',
    get label() {
      return translate('Change the shared golems');
    },
    get detail() {
      return translate(
        'Settings, routines, memory, files, skills, MCP servers, and their browser.',
      );
    },
  },
  {
    id: 'computers.control',
    get label() {
      return translate('Control their own computers');
    },
    get detail() {
      return translate('Only the computers their own devices run. Never this server or yours.');
    },
  },
  {
    id: 'agents.manage',
    get label() {
      return translate('Install and update agents');
    },
    get detail() {
      return translate('Runs npm install on this server for a catalog agent.');
    },
  },
];

@Component({
  selector: 'fauve-members-section',
  imports: [Vignette],
  templateUrl: './members-section.component.html',
  styleUrl: './members-section.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MembersSection {
  protected readonly tr = translate;

  private readonly facade = inject(MembersFacade);
  private readonly bots = inject(BotsFacade);
  private readonly companion = inject(CompanionFacade);

  readonly me = this.facade.me;
  readonly owner = this.facade.owner;
  readonly hostDevice = this.facade.hostDevice;
  readonly members = this.facade.members;
  readonly error = this.facade.error;
  readonly busy = this.facade.busy;
  readonly pending = this.facade.pending;
  readonly pairing = this.facade.pairing;
  readonly permissionRows = permissionRows;
  /** The companion answers to the owner alone: the server refuses to share it. */
  readonly golems = computed(() =>
    this.bots.bots().filter((bot) => bot.id !== doctorGolemId && bot.id !== this.companion.id()),
  );
  readonly newName = signal('');
  readonly deviceNames = signal<Readonly<Record<string, string>>>({});
  readonly devicePlatforms = signal<Readonly<Record<string, Platform>>>({});
  readonly removing = signal<string | null>(null);

  constructor() {
    const connection = inject(GatewayConnection);
    effect(() => {
      connection.activeId();
      untracked(() => this.facade.reload());
    });
  }

  hostEquivalent(permission: MemberPermission): boolean {
    return hostEquivalentPermissions.includes(permission);
  }

  holds(member: Member, permission: MemberPermission): boolean {
    return member.permissions.includes(permission);
  }

  shares(member: Member, golemId: string): boolean {
    return member.golemIds.includes(golemId);
  }

  liveDevices(member: Member): Member['devices'] {
    return member.devices.filter((device) => device.revokedAt === null);
  }

  onNewName(event: Event): void {
    this.newName.set(value(event));
  }

  add(event: Event): void {
    event.preventDefault();
    this.facade.create(this.newName());
    this.newName.set('');
  }

  onPermission(member: Member, permission: MemberPermission, event: Event): void {
    const on = checked(event);
    reset(event, this.holds(member, permission));
    this.facade.setPermission(member, permission, on);
  }

  onGolem(member: Member, golemId: string, event: Event): void {
    const on = checked(event);
    reset(event, this.shares(member, golemId));
    this.facade.setGolem(member, golemId, on);
  }

  toggleDisabled(member: Member): void {
    this.facade.setDisabled(member, member.disabledAt === null);
  }

  confirm(): void {
    this.facade.confirm();
  }

  cancel(): void {
    this.facade.cancel();
  }

  askRemove(member: Member): void {
    this.removing.set(member.id);
  }

  remove(member: Member): void {
    this.removing.set(null);
    this.facade.remove(member);
  }

  onDeviceName(member: Member, event: Event): void {
    this.deviceNames.update((names) => ({ ...names, [member.id]: value(event) }));
  }

  onDevicePlatform(member: Member, event: Event): void {
    const platform = value(event);
    if (platform === 'darwin' || platform === 'linux' || platform === 'ios') {
      this.devicePlatforms.update((platforms) => ({ ...platforms, [member.id]: platform }));
    }
  }

  pair(member: Member, event: Event): void {
    event.preventDefault();
    this.facade.pair(
      member,
      this.deviceNames()[member.id] ?? '',
      this.devicePlatforms()[member.id] ?? 'ios',
    );
  }

  dismissPairing(): void {
    this.facade.dismissPairing();
  }
}

function value(event: Event): string {
  const target = event.target;
  return target instanceof HTMLInputElement || target instanceof HTMLSelectElement
    ? target.value
    : '';
}

function reset(event: Event, held: boolean): void {
  if (event.target instanceof HTMLInputElement) {
    event.target.checked = held;
  }
}

function checked(event: Event): boolean {
  const target = event.target;
  return target instanceof HTMLInputElement && target.checked;
}
