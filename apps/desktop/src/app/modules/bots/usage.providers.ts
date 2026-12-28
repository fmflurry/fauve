import type { Provider } from '@angular/core';
import { TokenUsageFacade } from '@/modules/bots/application/facades/token-usage.facade';
import { LoadTokenUsageSessionsUseCase } from '@/modules/bots/application/use-cases/load-token-usage-sessions.use-case';
import { LoadTokenUsageUseCase } from '@/modules/bots/application/use-cases/load-token-usage.use-case';
import { TokenUsagePort } from '@/modules/bots/core/ports/token-usage.port';
import { TokenUsageGatewayAdapter } from '@/modules/bots/infrastructure/adapters/token-usage-gateway.adapter';

export function tokenUsageProviders(): Provider[] {
  return [
    TokenUsageFacade,
    LoadTokenUsageUseCase,
    LoadTokenUsageSessionsUseCase,
    { provide: TokenUsagePort, useClass: TokenUsageGatewayAdapter },
  ];
}
