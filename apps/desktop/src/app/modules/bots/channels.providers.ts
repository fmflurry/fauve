import type { Provider } from '@angular/core';
import { ChannelsFacade } from '@/modules/bots/application/facades/channels.facade';
import { ChannelsUseCase } from '@/modules/bots/application/use-cases/channels.use-case';
import { ChannelsPort } from '@/modules/bots/core/ports/channels.port';
import { ChannelsGatewayAdapter } from '@/modules/bots/infrastructure/adapters/channels-gateway.adapter';

export function channelsProviders(): Provider[] {
  return [
    ChannelsUseCase,
    ChannelsFacade,
    { provide: ChannelsPort, useClass: ChannelsGatewayAdapter },
  ];
}
