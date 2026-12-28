import type { BackupState } from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class BackupsPort {
  abstract read(): Observable<BackupState>;
  abstract create(): Observable<BackupState>;
  abstract remove(id: string): Observable<BackupState>;
  abstract restore(id: string): Observable<BackupState>;
  abstract cancelRestore(): Observable<BackupState>;
}
