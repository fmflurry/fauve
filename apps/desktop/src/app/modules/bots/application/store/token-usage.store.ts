import type { TokenUsageReport, TokenUsageSessionPage } from '@fauve/shared/token-usage';
import { Store } from 'flurryx';

interface TokenUsageStoreConfig {
  REPORT: TokenUsageReport;
  TODAY: TokenUsageSessionPage;
}

export const TokenUsageStore = Store.for<TokenUsageStoreConfig>().build({ historyLimit: 0 });
