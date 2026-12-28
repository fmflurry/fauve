import type { Observable } from 'rxjs';
import type { AgentLogin, ProviderUsage } from '@fauve/shared';

export abstract class ProviderUsagePort {
  abstract usage(fresh?: boolean): Observable<ProviderUsage[]>;
  abstract startProviderSignIn(agent: string): Observable<AgentLogin>;
  abstract finishProviderSignIn(agent: string, code: string): Observable<void>;
  abstract waitProviderSignIn(agent: string): Observable<void>;
  abstract cancelProviderSignIn(agent: string): Observable<void>;
}
