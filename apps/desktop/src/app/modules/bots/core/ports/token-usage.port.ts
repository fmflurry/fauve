import type { Observable } from 'rxjs';
import type {
  TokenUsageFilter,
  TokenUsagePeriod,
  TokenUsageReport,
  TokenUsageSessionPage,
  TokenUsageSessionQuery,
} from '@fauve/shared/token-usage';

export abstract class TokenUsagePort {
  abstract report(
    period: TokenUsagePeriod,
    filter?: TokenUsageFilter,
  ): Observable<TokenUsageReport>;
  abstract sessions(query: TokenUsageSessionQuery): Observable<TokenUsageSessionPage>;
}
