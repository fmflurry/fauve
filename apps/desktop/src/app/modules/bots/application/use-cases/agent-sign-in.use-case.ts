import { Injectable, inject } from '@angular/core';
import type { AgentSignIn } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { AgentSignInPort } from '@/modules/bots/core/ports/agent-sign-in.port';

@Injectable()
export class AgentSignInUseCase {
  private readonly port = inject(AgentSignInPort);

  list(agent: string): Observable<AgentSignIn[]> {
    return this.port.signIns(agent);
  }

  signIn(agent: string, account: string, key: string): Observable<AgentSignIn[]> {
    return this.port.signIn(agent, account, key);
  }
}
