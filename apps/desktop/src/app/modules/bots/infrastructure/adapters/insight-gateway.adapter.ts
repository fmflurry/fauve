import { Injectable, inject } from '@angular/core';
import {
  messageBookmarks,
  type BookmarkChange,
  type MessageBookmark,
  automationView,
  type AutomationView,
  type AutomationDecision,
  followUpView,
  type FollowUpCommand,
  type FollowUpView,
  parseRecap,
  parseSearchResult,
  type Recap,
  type SearchResult,
} from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { InsightPort } from '@/modules/bots/core/ports/insight.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class InsightGatewayAdapter extends InsightPort {
  private readonly endpoint = inject(GatewayEndpoint);

  bookmarks(botId: string, change?: BookmarkChange): Observable<MessageBookmark[]> {
    const path = `/v1/bots/${encodeURIComponent(botId)}/bookmarks`;
    return defer(() => (change ? this.endpoint.put(path, change) : this.endpoint.get(path))).pipe(
      map((raw) => messageBookmarks.parse(raw)),
    );
  }

  automations(owner: string, change?: AutomationDecision): Observable<AutomationView> {
    const path = '/v1/companion/automations';
    return defer(() =>
      change ? this.endpoint.post(path, { owner, change }) : this.endpoint.get(path),
    ).pipe(map((raw) => automationView.parse(raw)));
  }
  followUps(command?: FollowUpCommand): Observable<FollowUpView> {
    const path = '/v1/follow-ups';
    return defer(() =>
      command ? this.endpoint.post(path, command) : this.endpoint.get(path),
    ).pipe(map((data) => followUpView.parse(data)));
  }

  search(query: string): Observable<SearchResult> {
    return defer(() =>
      from(this.endpoint.get(`/v1/search?${new URLSearchParams({ q: query })}`)),
    ).pipe(
      map((payload) => {
        const parsed = parseSearchResult(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The search result is invalid');
        }
        return parsed.data;
      }),
    );
  }

  recap(sinceIso: string): Observable<Recap> {
    return defer(() =>
      from(this.endpoint.get(`/v1/recap?${new URLSearchParams({ since: sinceIso })}`)),
    ).pipe(
      map((payload) => {
        const parsed = parseRecap(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The recap is invalid');
        }
        return parsed.data;
      }),
    );
  }
}
