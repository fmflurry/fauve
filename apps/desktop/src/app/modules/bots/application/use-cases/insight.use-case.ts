import { Injectable, inject } from '@angular/core';
import type {
  BookmarkChange,
  MessageBookmark,
  AutomationView,
  AutomationDecision,
  FollowUpCommand,
  FollowUpView,
  Recap,
  SearchResult,
} from '@fauve/shared';
import type { Observable } from 'rxjs';
import { InsightPort } from '@/modules/bots/core/ports/insight.port';

@Injectable()
export class InsightUseCase {
  private readonly port = inject(InsightPort);

  bookmarks(botId: string, change?: BookmarkChange): Observable<MessageBookmark[]> {
    return this.port.bookmarks(botId, change);
  }

  automations(owner: string, change?: AutomationDecision): Observable<AutomationView> {
    return this.port.automations(owner, change);
  }
  followUps(command?: FollowUpCommand): Observable<FollowUpView> {
    return this.port.followUps(command);
  }

  search(query: string): Observable<SearchResult> {
    return this.port.search(query);
  }

  recap(sinceIso: string): Observable<Recap> {
    return this.port.recap(sinceIso);
  }
}
