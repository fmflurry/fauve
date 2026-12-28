import { Injectable, inject } from '@angular/core';
import type { BackupState } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { BackupsPort } from '@/modules/bots/core/ports/backups.port';

@Injectable()
export class BackupsUseCase {
  private readonly port = inject(BackupsPort);

  read(): Observable<BackupState> {
    return this.port.read();
  }

  create(): Observable<BackupState> {
    return this.port.create();
  }

  remove(id: string): Observable<BackupState> {
    return this.port.remove(id);
  }

  restore(id: string): Observable<BackupState> {
    return this.port.restore(id);
  }

  cancelRestore(): Observable<BackupState> {
    return this.port.cancelRestore();
  }
}
