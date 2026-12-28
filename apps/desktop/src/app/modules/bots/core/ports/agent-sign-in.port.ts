import type { Observable } from 'rxjs';
import type { AgentSignIn } from '@fauve/shared';

export abstract class AgentSignInPort {
  abstract signIns(agent: string): Observable<AgentSignIn[]>;
  abstract signIn(agent: string, account: string, key: string): Observable<AgentSignIn[]>;
}
