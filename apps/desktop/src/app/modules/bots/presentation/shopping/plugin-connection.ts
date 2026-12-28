import { DestroyRef, effect, inject } from '@angular/core';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';
import { sidebarConnection } from '@/modules/bots/core/rules/sidebar-connection';

export function followShopping() {
  const connection = inject(GatewayConnection);
  const bots = inject(BotsFacade);
  const shop = inject(ShoppingFacade);
  const destroy = inject(DestroyRef);
  void connection.prepare().then(() => {
    if (!destroy.destroyed && connection.activeId()) bots.loadBots();
  });
  effect(() => {
    const connected = sidebarConnection(null, bots.connectionStatus()).state === 'connected';
    shop.follow((connection.activeId() ?? '') + ' ' + connection.url(), connected);
  });
  return shop;
}
