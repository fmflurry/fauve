import type { Observable } from 'rxjs';
import type {
  AgentSummary,
  AgentVersion,
  ModelList,
  PairingCode,
  PushSubscriptionRequest,
  ServerSettings,
  UpdateServerSettingsRequest,
} from '@fauve/shared';

export abstract class ServerSettingsPort {
  abstract settings(): Observable<ServerSettings>;
  abstract updateSettings(patch: UpdateServerSettingsRequest): Observable<ServerSettings>;
  abstract serverModels(): Observable<ModelList>;
  abstract pairingState(id: string, cancel: boolean): Promise<'pending' | 'paired' | 'expired'>;
  abstract pairDevice(
    device?: import('@fauve/shared').CreatePairingRequest,
  ): Observable<PairingCode>;
  abstract pushKey(): Observable<string>;
  abstract subscribePush(subscription: PushSubscriptionRequest): Observable<void>;
  abstract installAgent(id: string): Observable<AgentSummary[]>;
  abstract agentVersions(): Observable<AgentVersion[]>;
}
