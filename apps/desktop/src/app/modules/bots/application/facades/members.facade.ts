import { translate } from '@/core/i18n';
import { Injectable, computed, inject, signal } from '@angular/core';
import {
  grantsHostAccess,
  type Me,
  type Member,
  type MemberPermission,
  type PairingCode,
  type UpdateMemberRequest,
} from '@fauve/shared';
import { syncToStore } from 'flurryx';
import { EMPTY, catchError, filter, tap, type Observable } from 'rxjs';
import { MembersStore } from '@/modules/bots/application/store/members.store';
import { MembersUseCase } from '@/modules/bots/application/use-cases/members.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

export type PendingGrant = {
  readonly memberId: string;
  readonly memberName: string;
  readonly patch: UpdateMemberRequest;
};

export type ShownPairing = PairingCode & { readonly memberId: string };

const noMembers: Member[] = [];

@Injectable()
export class MembersFacade {
  readonly store = inject(MembersStore);
  private readonly useCase = inject(MembersUseCase);
  private readonly errorState = signal<string | null>(null);
  private readonly busyState = signal(false);
  private readonly pendingState = signal<PendingGrant | null>(null);
  private readonly pairingState = signal<ShownPairing | null>(null);
  private ticket = 0;

  readonly me = computed<Me | null>(() => this.store.get('ME')().data ?? null);
  readonly owner = computed(() => this.me()?.member.owner === true);
  readonly hostDevice = computed(() => this.me()?.hostDevice === true);
  readonly members = computed(() =>
    (this.store.get('MEMBERS')().data ?? noMembers).filter((member) => !member.owner),
  );
  readonly error = this.errorState.asReadonly();
  readonly busy = this.busyState.asReadonly();
  readonly pending = this.pendingState.asReadonly();
  readonly pairing = this.pairingState.asReadonly();

  @Untracked()
  load(): void {
    const ticket = this.ticket;
    this.errorState.set(null);
    this.useCase
      .me()
      .pipe(
        catchError((error: unknown) => {
          if (ticket === this.ticket) {
            this.fail(error, translate('Could not read your account'));
          }
          return EMPTY;
        }),
        filter(() => ticket === this.ticket),
        syncToStore(this.store, 'ME'),
        tap((me) => {
          if (me.member.owner) {
            this.refresh();
          }
        }),
      )
      .subscribe();
  }

  @Untracked()
  create(name: string): void {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return;
    }
    this.run(this.useCase.create(trimmed), () => this.refresh());
  }

  @Untracked()
  setPermission(member: Member, permission: MemberPermission, on: boolean): void {
    const permissions = on
      ? [...member.permissions.filter((entry) => entry !== permission), permission]
      : member.permissions.filter((entry) => entry !== permission);
    this.change(member, { permissions });
  }

  @Untracked()
  setGolem(member: Member, golemId: string, on: boolean): void {
    const golemIds = on
      ? [...member.golemIds.filter((entry) => entry !== golemId), golemId]
      : member.golemIds.filter((entry) => entry !== golemId);
    this.change(member, { golemIds });
  }

  @Untracked()
  setDisabled(member: Member, disabled: boolean): void {
    this.change(member, { disabled });
  }

  @Untracked()
  confirm(): void {
    const pending = this.pendingState();
    if (pending === null) {
      return;
    }
    this.pendingState.set(null);
    this.send(pending.memberId, { ...pending.patch, acknowledgeHostAccess: true });
  }

  cancel(): void {
    this.pendingState.set(null);
  }

  @Untracked()
  remove(member: Member): void {
    this.run(this.useCase.remove(member.id), () => {
      if (this.pairingState()?.memberId === member.id) {
        this.pairingState.set(null);
      }
      this.refresh();
    });
  }

  pair(member: Member, name: string, platform: 'darwin' | 'linux' | 'ios'): void {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return;
    }
    this.run(this.useCase.pair(member.id, { name: trimmed, platform }), (code) =>
      this.pairingState.set({ ...code, memberId: member.id }),
    );
  }

  dismissPairing(): void {
    this.pairingState.set(null);
  }

  private change(member: Member, patch: UpdateMemberRequest): void {
    const after = {
      permissions: patch.permissions ?? member.permissions,
      golemIds: patch.golemIds ?? member.golemIds,
    };
    if (grantsHostAccess(member, after)) {
      this.pendingState.set({ memberId: member.id, memberName: member.name, patch });
      return;
    }
    this.send(member.id, patch);
  }

  private send(id: string, patch: UpdateMemberRequest): void {
    this.run(this.useCase.update(id, patch), (updated) =>
      this.store.update('MEMBERS', {
        data: (this.store.get('MEMBERS')().data ?? noMembers).map((member) =>
          member.id === updated.id ? updated : member,
        ),
      }),
    );
  }

  @Untracked()
  reload(): void {
    this.ticket += 1;
    this.store.clearAll();
    this.pendingState.set(null);
    this.pairingState.set(null);
    this.load();
  }

  private refresh(): void {
    const ticket = this.ticket;
    this.useCase
      .list()
      .pipe(
        catchError((error: unknown) => {
          if (ticket === this.ticket) {
            this.fail(error, translate('Could not read the members'));
          }
          return EMPTY;
        }),
        filter(() => ticket === this.ticket),
        syncToStore(this.store, 'MEMBERS'),
      )
      .subscribe();
  }

  private run<T>(task: Observable<T>, done: (value: T) => void): void {
    this.busyState.set(true);
    this.errorState.set(null);
    task.subscribe({
      next: (value) => {
        this.busyState.set(false);
        done(value);
      },
      error: (error: unknown) => {
        this.busyState.set(false);
        this.fail(error, translate('The change did not save'));
      },
    });
  }

  private fail(error: unknown, fallback: string): void {
    this.errorState.set(
      error instanceof Error && error.message.length > 0 ? error.message : fallback,
    );
  }
}
