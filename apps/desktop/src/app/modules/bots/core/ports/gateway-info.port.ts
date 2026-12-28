import type { Observable } from 'rxjs';
import type { AgentSummary, ModelList } from '@fauve/shared';

export abstract class GatewayInfoPort {
  abstract modelLabel(): Observable<string>;
  abstract agents(): Observable<AgentSummary[]>;
  abstract models(botId: string): Observable<ModelList>;
  abstract providerModels(
    agent: string,
    model?: string | null,
    defaults?: 'agent' | 'bot',
  ): Observable<ModelList>;
}
