import type {
  CompanionAnswer,
  CompanionPreset,
  CompanionRequest,
  CompanionInbox,
  CompanionReadChange,
  SaveCompanionPreset,
} from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class CompanionPort {
  abstract results(): Observable<CompanionInbox>;
  abstract setRead(change: CompanionReadChange): Observable<CompanionInbox>;
  abstract markRead(id: string): Observable<CompanionInbox>;
  abstract presets(): Observable<readonly CompanionPreset[]>;
  abstract savePreset(preset: SaveCompanionPreset): Observable<readonly CompanionPreset[]>;
  abstract deletePreset(id: string): Observable<readonly CompanionPreset[]>;
  abstract awaken(request: CompanionRequest): Observable<CompanionAnswer>;
}
