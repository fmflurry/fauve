import { Injectable, inject } from '@angular/core';
import type { TokenUsageSessionPage, TokenUsageSessionQuery } from '@fauve/shared/token-usage';
import type { Observable } from 'rxjs';
import { TokenUsagePort } from '@/modules/bots/core/ports/token-usage.port';

@Injectable()
export class LoadTokenUsageSessionsUseCase {
  private readonly port = inject(TokenUsagePort);

  execute(query: TokenUsageSessionQuery): Observable<TokenUsageSessionPage> {
    return this.port.sessions(query);
  }
}
