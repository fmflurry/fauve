import { Injectable, inject } from '@angular/core';
import type {
  TokenUsageFilter,
  TokenUsagePeriod,
  TokenUsageReport,
} from '@fauve/shared/token-usage';
import type { Observable } from 'rxjs';
import { TokenUsagePort } from '@/modules/bots/core/ports/token-usage.port';

@Injectable()
export class LoadTokenUsageUseCase {
  private readonly port = inject(TokenUsagePort);

  execute(period: TokenUsagePeriod, filter?: TokenUsageFilter): Observable<TokenUsageReport> {
    return this.port.report(period, filter);
  }
}
