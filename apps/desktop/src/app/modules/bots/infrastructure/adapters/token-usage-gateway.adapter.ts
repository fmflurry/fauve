import { Injectable, inject } from '@angular/core';
import {
  parseTokenUsageReport,
  parseTokenUsageSessionPage,
  tokenUsageReportParams,
  tokenUsageSessionParams,
  type TokenUsageFilter,
  type TokenUsagePeriod,
  type TokenUsageReport,
  type TokenUsageSessionPage,
  type TokenUsageSessionQuery,
} from '@fauve/shared/token-usage';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { TokenUsagePort } from '@/modules/bots/core/ports/token-usage.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class TokenUsageGatewayAdapter extends TokenUsagePort {
  private readonly endpoint = inject(GatewayEndpoint);

  report(period: TokenUsagePeriod, filter?: TokenUsageFilter): Observable<TokenUsageReport> {
    return defer(() =>
      from(this.endpoint.get(`/v1/usage?${tokenUsageReportParams(period, filter)}`)),
    ).pipe(
      map((payload) => {
        const parsed = parseTokenUsageReport(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The usage report is invalid');
        }
        return parsed.data;
      }),
    );
  }

  sessions(query: TokenUsageSessionQuery): Observable<TokenUsageSessionPage> {
    return defer(() =>
      from(this.endpoint.get(`/v1/usage/sessions?${tokenUsageSessionParams(query)}`)),
    ).pipe(
      map((payload) => {
        const parsed = parseTokenUsageSessionPage(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The usage sessions are invalid');
        }
        return parsed.data;
      }),
    );
  }
}
