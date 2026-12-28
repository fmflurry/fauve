import { Injectable, inject } from '@angular/core';
import { readBrowserCard, type BrowserCard } from '@fauve/shared/browser-card';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { BrowserCardPort } from '@/modules/bots/core/ports/browser-card.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class BrowserCardGatewayAdapter extends BrowserCardPort {
  private readonly endpoint = inject(GatewayEndpoint);

  read(botId: string): Observable<BrowserCard> {
    return defer(() =>
      from(this.endpoint.get(`/v1/bots/${encodeURIComponent(botId)}/browser/card`)),
    ).pipe(
      map((payload) => {
        const card = readBrowserCard(payload);
        if (card === null) {
          throw new GatewayRequestError('invalid', 'The browser card answer is invalid');
        }
        return card;
      }),
    );
  }
}
