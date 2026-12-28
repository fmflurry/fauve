import { Injectable, inject } from '@angular/core';
import type { AgentLogin } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { ProviderUsagePort } from '@/modules/bots/core/ports/provider-usage.port';

@Injectable()
export class ProviderSignInUseCase {
  private readonly port = inject(ProviderUsagePort);

  start(agent: string): Observable<AgentLogin> {
    return this.port.startProviderSignIn(agent);
  }

  finish(agent: string, code: string): Observable<void> {
    return this.port.finishProviderSignIn(agent, code);
  }

  wait(agent: string): Observable<void> {
    return this.port.waitProviderSignIn(agent);
  }

  cancel(agent: string): Observable<void> {
    return this.port.cancelProviderSignIn(agent);
  }
}
