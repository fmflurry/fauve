import { locale, translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type { Backup } from '@fauve/shared';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BackupsFacade } from '@/modules/bots/application/facades/backups.facade';
import { fileSizeLabel } from '@/modules/bots/core/rules/card-files';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';

const pollMs = 1_500;

const kinds: Record<Backup['kind'], string> = {
  get daily() {
    return translate('Automatic');
  },
  get manual() {
    return translate('Made by you');
  },
  get 'before-restore'() {
    return translate('Before a restore');
  },
};

@Component({
  selector: 'fauve-backups-section',
  imports: [ConfirmDialog],
  templateUrl: './backups-section.component.html',
  styleUrl: './backups-section.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BackupsSection {
  protected readonly tr = translate;

  protected readonly facade = inject(BackupsFacade);
  protected readonly state = this.facade.state;
  protected readonly asked = signal<{
    readonly what: 'restore' | 'delete';
    readonly backup: Backup;
  } | null>(null);
  protected readonly size = fileSizeLabel;
  protected readonly waiting = computed(() => {
    const id = this.state()?.restoring ?? null;
    return this.state()?.backups.find((backup) => backup.id === id) ?? null;
  });

  constructor() {
    const connection = inject(GatewayConnection);
    effect(() => {
      connection.activeId();
      untracked(() => {
        this.asked.set(null);
        this.facade.reload();
      });
    });
    effect((onCleanup) => {
      if (this.state()?.running === true && !this.facade.busy()) {
        const timer = setTimeout(() => this.facade.refresh(), pollMs);
        onCleanup(() => clearTimeout(timer));
      }
    });
  }

  protected when(backup: Backup): string {
    return new Date(backup.createdAt).toLocaleString(locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  protected kind(backup: Backup): string {
    return kinds[backup.kind];
  }

  protected confirm(): void {
    const asked = this.asked();
    this.asked.set(null);
    if (asked?.what === 'restore') {
      this.facade.restore(asked.backup.id);
    } else if (asked?.what === 'delete') {
      this.facade.remove(asked.backup.id);
    }
  }
}
